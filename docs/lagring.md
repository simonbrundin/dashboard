---
title: Lagring
description: Hur lagringen i cluster1 är uppbyggd - Talos-volymer, Longhorn-diskar, lagringspooler - och hur en ny hårddisk läggs till.
order: 1
nav: true
navOrder: 10
icon: i-lucide-hard-drive
updated: 2026-12-15
---

# Lagring

Klustret har ingen extern lagring: varje worker har egna diskar, och Longhorn
replikerar mellan dem. Lagringen består av fyra lager som måste stämma med
varandra - glappar ett av dem ser disken ut att finnas men går inte att använda.

Talos v1.14.7 · Longhorn v1.12.1 · nio worker-noder · XFS på alla datadiskar ·
backup till Backblaze B2

> Live-status för alla lager finns i [Diskvyn](/diskar).

## Så hänger lagret ihop

En PVC blir en Longhorn-volym, som blir replikor, som blir filer på en disk som
Talos har formaterat och monterat. Varje pil nedåt är ett lager som ägs av en egen
fil i Git.

```
PVC i en app (storageClassName: longhorn-ssd)
   │
   ▼
Longhorn-volym ── 3 replikor, en per nod
   │               väljs av StorageClassens diskSelector: ssd
   ▼
Longhorn Node: worker-3.spec.disks.ssd-1
   │               path: /var/mnt/ssd-1   tags: [ssd]
   ▼
Talos-volym u-ssd-1 (XFS) monterad på /var/mnt/
   │               UserVolumeConfig i talos/patches/workers/worker-3/disks/
   ▼
Fysisk disk i /dev/disk/by-id/ata-...
```

| Lager | Ägs av | Fil | Ansvar |
| --- | --- | --- | --- |
| Talos | cluster1 | `talos/patches/workers/<nod>/disks/*.yaml` | Partitionera, formatera XFS, montera på `/var/mnt/<namn>` |
| Longhorn-disk | Flux | `infrastructure-flux/components/longhorn-system/resources/node-<nod>.yaml` | Peka ut sökvägen, sätta tagg, styra schemaläggning |
| StorageClass | Flux | `.../longhorn-system/storageclass-*.yaml` | Antal replikor och vilken tagg volymer får landa på |
| PVC | App-repot | appens manifests | Beställer storlek och klass |

## EPHEMERAL är inte lagring

Longhorns standarddisk är `/var/lib/longhorn/`. På Talos ligger `/var` på
**EPHEMERAL-partitionen** - alltså systemdisken, samma disk som operativsystemet.
En uppgradering rör den inte, men en ominstallation formaterar om den
(`talosctl reset` har `--wipe-mode all` som default). Alla replikor som bara låg
där är då borta.

| Sökväg | Disk | Överlever ominstallation? | Används till |
| --- | --- | --- | --- |
| `/var/lib/longhorn/` | Systemdisken (EPHEMERAL) | **Nej** | Bara det som får försvinna. `allowScheduling: false` överallt. |
| `/var/mnt/ssd-1` | Egen datadisk | **Ja** | Allt som ska överleva. Nyckeln `ssd-1` i Node-CR:n. |

Tre saker hindrar att data hamnar på EPHEMERAL igen: varje `default-disk-*` har
`allowScheduling: false`, `createDefaultDiskLabeledNodes: true` gör att en ny nod
inte får någon schemaläggbar standarddisk alls, och StorageClasserna väljer disk
med tagg. Replikor som redan ligger där flyttas inte automatiskt - de måste skapas
om.

## Lagringspooler

En disk får en tagg (`ssd` eller `hdd`) i Node-CR:n. StorageClassens
`diskSelector` väljer bara diskar med den taggen - det är så en volym hamnar i
rätt pool utan att någon pekar ut en nod.

| Klass | Tagg | Replikor | Används till |
| --- | --- | --- | --- |
| `longhorn` | (ingen - vilken schemaläggbar disk som helst) | 3 | Chartens defaultklass. Skapas av Longhorn själv och pekas på backup-targeten. |
| `longhorn-ssd` | `ssd` | 3 | Databaser och konfigvolymer som måste överleva en nod eller disk. |
| `longhorn-media` | `hdd` | 1 | Filmer, serier och annat som går att hämta igen. En replika med flit. |
| `cnpg` | `ssd` | 1 | CloudNativePG. Postgres replikerar själv, så Longhorn-redundansen är onödig. En Kyverno-policy nekar kluster som pekar på någon annan klass. |
| `longhorn-single-replica` | (ingen) | 1 | Engångsvolymer där data är återskapbart. |
| `longhorn-static` | (ingen) | - | Sätts av Longhorn själv när en PV/PVC skapas för en volym som redan finns på en disk. Skapas om av longhorn-manager - radera den inte. |

Klassparametrarna gäller bara volymer som skapas efteråt:
`StorageClass.spec.parameters` är immutable, och att ändra `numberOfReplicas` rör
inte en volym som redan finns.

## Lägg till en ny hårddisk

Två filer och en push. Ingenting skrivs direkt i klustret - Talos-patchen
appliceras med `simon talos update config`, diskposten går via Flux.

### 1. Bestäm pool och hitta diskens by-id

En SSD/NVMe blir `ssd-N` med taggen `ssd`, en rotationsdisk blir `hdd-N` med
taggen `hdd`. En USB-sticka blir `usb-N`: taggen `usb` och
`allowScheduling: false`, eftersom flash inte ska bära replikor. Prefixet är
kontraktet - generatorn (`talos/generate-longhorn-nodes.py`) och diskvyn sätter
tagg och schemaläggning utifrån det, så en sticka som heter `ssd-N` blir felaktigt
schemalagd. Läs av disken på noden - inte på din egen maskin:

```bash
talosctl -n <NOD-IP> get disks
talosctl -n <NOD-IP> list /dev/disk/by-id
```

Välj `ata-` eller `nvme-`-aliaset. Det är diskens egen identitet. `usb-`-aliaset
sitter i bryggan och kan finnas på flera noder och peka på helt olika diskar - det
får bara användas när disken saknar eget alias.

### 2. Skapa Talos-patchen

En fil per volym, i nodens diskmapp:

```
talos/patches/workers/<NOD>/disks/ssd-2.yaml

apiVersion: v1alpha1
kind: UserVolumeConfig
name: ssd-2
volumeType: disk
provisioning:
  diskSelector:
    match: "'/dev/disk/by-id/ata-...' in disk.symlinks"
```

`volumeType: disk` krävs av Talos v1.14 - annars kräver volymen
`minSize`/`maxSize`, vilket skulle partitionera om en disk som redan har data.
Volymen monteras alltid på `/var/mnt/<name>`.

### 3. Applicera och starta om noden

```
simon talos update config <NOD>
talosctl -n <NOD-IP> reboot --wait
```

Talos formaterar och monterar disken vid boot - patchen ensam räcker inte. Har
noden inga pods som måste flyttas kan du starta om den direkt; annars låter du
Longhorn evakuera först.

### 4. Verifiera att volymen blev rätt

```
talosctl -n <NOD-IP> get volumestatus u-ssd-2 -o yaml
talosctl -n <NOD-IP> get mounts | grep ssd-2
```

Förväntat: `phase: ready`, `filesystem: xfs` och rätt storlek. Står det
`filesystem: gpt` eller `phase: failed` har disken gammalt innehåll - se "Disk med
gammalt innehåll" nedan.

### 5. Deklarera disken i Longhorn

Lägg disken i nodens Node-CR. Standarddisken måste stå kvar i samma `spec`,
annars skriver Longhorns manager över kartan:

```
infrastructure-flux/components/longhorn-system/resources/node-<NOD>.yaml

spec:
  disks:
    default-disk-...:          # rör inte, allowScheduling: false
      path: /var/lib/longhorn/
      allowScheduling: false
      evictionRequested: false
    ssd-2:
      path: /var/mnt/ssd-2
      diskType: filesystem
      tags:
        - ssd
      allowScheduling: true
      evictionRequested: false
```

Ny nod? Registrera filen i `resources/kustomization.yaml` också. Läs av
standarddiskens nyckel med `jq '.spec.disks | keys'` i stället för att gissa - en
felstavad nyckel skapar en ny diskpost i stället för att uppdatera den befintliga.

### 6. Pusha och låt Flux applicera

```bash
git -C ~/repos/infrastructure commit -am "feat(longhorn): disk ssd-2 på <NOD>"
git -C ~/repos/infrastructure push
flux reconcile kustomization flux-system --with-source
```

Node-CR:erna synkas av `resources`-steget, som ligger efter chartens CRD:er. De
har `kustomize.toolkit.fluxcd.io/prune: disabled` - en borttagen Node-CR raderas
inte, eftersom Longhorn då skulle glömma replikorna på disken.

### 7. Kontrollera i diskvyn

[Diskvyn](/diskar) visar de tre lagren per nod: vad Talos ser, vad som är monterat
och vad Longhorn använder. Där syns också om en disk ligger i men saknar montering,
eller om en Longhorn-post pekar på en sökväg som inte finns. Knappen "Lägg till" på
en okonfigurerad disk genererar samma filer som stegen ovan.

### Disk med gammalt innehåll

Har disken redan en partitionstabell eller ett gammalt `longhorn-disk.cfg` kan
Talos inte formatera den. Ordningen är viktig: volymen måste bort ur maskinconfigen
först, annars är enheten låst. Därefter wipas disken och volymen läggs tillbaka.

```bash
# 1. Ta bort UserVolumeConfig-dokumentet ur talos/patches/workers/<NOD>/disks/
# 2. Wipa datadisken (full sökväg krävs)
talosctl -n <NOD-IP> reset --graceful=false --reboot=true \
  --user-disks-to-wipe=/dev/sda --wipe-mode=user-disks --wait
# 3. Lägg tillbaka volymen och applicera configen
simon talos update config <NOD>
```

> **Varning:** Steg 2 tar noden ur klustret. Har disken replikor måste de flyttas
> först - en wipe raderar dem. Wipa aldrig en disk du inte vet är tom.

## Vanliga fallgropar

| Symtom | Orsak | Åtgärd |
| --- | --- | --- |
| `filesystem type mismatch: gpt != xfs` | Disken har en gammal partitionstabell (ofta GPT) i stället för XFS. | Wipa disken och lägg till volymen igen - Talos formaterar den då själv. |
| Volymen blir klar men Longhorn ser fel storlek | Fel blockenhet monterades, t.ex. systemdisken i stället för datadisken. | Jämför `talosctl get volumestatus` med `talosctl get mounts` innan du går vidare. |
| Longhorn vägrar använda disken på en annan nod likadan | `usb-`-aliaset sitter i bryggan och är inte nodunikt - samma id kan peka på olika diskar. | Matcha på diskens eget `ata-`/`nvme-`-alias. Använd `usb-` bara när inget annat finns. |
| Två diskposter med samma sökväg | Diskens `longhorn-disk.cfg` har ett annat namn än nyckeln i Node-CR:n. | Läs av nyckeln med `jq '.spec.disks \| keys'` och behåll namnet - eller uppdatera cfg-filen. |
| `blockdevice sda is in use by volume u-ssd-1` | Talos håller kvar enheten så länge volymen finns i maskinconfigen. | Ta bort UserVolumeConfig-dokumentet först, wipa, och lägg tillbaka det sedan. |
| `... disks on node worker-3 are being syncing and please retry later` | Longhorns webhook synkar spec och status och tillåter bara en ändring i taget. | Vänta 30-60 sekunder och låt Flux göra ändringen i stället för en manuell patch. |
| Disken blir aldrig schemalagd trots att den är Ready | `allowScheduling: false` på disken (avsiktligt för USB-stickorna), eller 100 %+ schemalagt. | Se procenten i diskvyn. Överprovisioneringen räknar nominell volymstorlek, inte faktisk användning. |
| En volym försvinner vid ominstallation av en nod | Alla replikor låg på `default-disk-*` i `/var/lib/longhorn/`, som ligger på EPHEMERAL. | Flytta volymen till en pool med dedikerad disk, eller återställ från backup. |

## Felsöka en disk

Kontrollera alltid båda lagren - ett fel i det ena ser ofta ut som ett fel i det
andra.

```bash
# Talos: finns volymen, är den XFS och var är den monterad?
talosctl -n <NOD-IP> get volumestatus u-<namn> -o yaml
talosctl -n <NOD-IP> get mounts

# Longhorn: ser noden disken, och får den replikor?
kubectl -n longhorn-system get nodes.longhorn.io <NOD> \
  -o json | jq '.status.diskStatus | map_values({storageMaximum, storageAvailable, conditions})'

# Vilka replikor ligger på noden just nu?
kubectl -n longhorn-system get replicas.longhorn.io -o wide | grep <NOD>

# Är backupen igång?
kubectl -n longhorn-system get backuptargets.longhorn.io
```

Longhorn-replikering är redundans, inte backup. Tre replikor i samma kluster
skyddar mot att en disk dör - inte mot att en nod installeras om eller att en PVC
raderas. Den nattliga backupen till Backblaze B2 är därför inte valfri för pooler
med en replika.

## Läs vidare

- [Diskvyn](/diskar) - live-status för alla tre lagren, och flödet som genererar
  filerna när du lägger till en disk.
- [Diskguiden i infrastruktur-repot](/docs/infrastructure/add-disk-to-longhorn) -
  hela proceduren med felsökning och återställning efter ominstallation.
- [Longhorn-komponentens README](https://github.com/simonbrundin/infrastructure/blob/main/infrastructure-flux/components/longhorn-system/README.md) -
  varför poolerna ser ut som de gör, backup-targeten och kända svagheter.
