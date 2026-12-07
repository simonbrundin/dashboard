<script setup lang="ts">
useHead({
  title: 'Lagring | Dokumentation',
  meta: [
    {
      name: 'description',
      content:
        'Hur lagringen i cluster1 är uppbyggd - Talos-volymer, Longhorn-diskar, lagringspooler - och hur en ny hårddisk läggs till.',
    },
  ],
})

useSeoMeta({
  title: 'Lagring',
  description:
    'Så fungerar lagringen i klustret och så lägger du till en ny hårddisk, steg för steg.',
})

/**
 * Lagringspoolerna som de ser ut i klustret.
 *
 * Källa: `infrastructure-flux/components/longhorn-system/storageclass-*.yaml`
 * (syns live med `kubectl get sc`). Parametrarna gäller bara volymer som skapas
 * efteråt - `StorageClass.spec.parameters` är immutable i Kubernetes.
 */
const pools = [
  {
    name: 'longhorn',
    selector: '(ingen - vilken schemaläggbar disk som helst)',
    replicas: '3',
    use: 'Chartens defaultklass. Skapas av Longhorn själv och pekas på backup-targeten.',
  },
  {
    name: 'longhorn-ssd',
    selector: 'ssd',
    replicas: '3',
    use: 'Databaser och konfigvolymer som måste överleva en nod eller disk.',
  },
  {
    name: 'longhorn-media',
    selector: 'hdd',
    replicas: '1',
    use: 'Filmer, serier och annat som går att hämta igen. En replika med flit.',
  },
  {
    name: 'cnpg',
    selector: '(ingen - vilken schemaläggbar disk som helst)',
    replicas: '1',
    use: 'CloudNativePG. Postgres replikerar själv, så Longhorn-redundansen är onödig.',
  },
  {
    name: 'longhorn-single-replica',
    selector: '(ingen)',
    replicas: '1',
    use: 'Engångsvolymer där data är återskapbart.',
  },
  {
    name: 'longhorn-vault',
    selector: '(ingen)',
    replicas: '3',
    use: 'Äldre klass som inte används. Finns kvar för volymer som redan är skapade med den.',
  },
  {
    name: 'longhorn-static',
    selector: '(ingen)',
    replicas: '-',
    use: 'Handpålagda volymer som redan finns på en disk.',
  },
]

/** Vanliga fel vid diskhantering, och vad de egentligen betyder. */
const pitfalls = [
  {
    symptom: '`filesystem type mismatch: gpt != xfs`',
    cause: 'Disken har en gammal partitionstabell (ofta GPT) i stället för XFS.',
    fix: 'Wipa disken och lägg till volymen igen - Talos formaterar den då själv.',
  },
  {
    symptom: 'Volymen blir klar men Longhorn ser fel storlek',
    cause: 'Fel blockenhet monterades, t.ex. systemdisken i stället för datadisken.',
    fix: 'Jämför `talosctl get volumestatus` med `talosctl get mounts` innan du går vidare.',
  },
  {
    symptom: 'Longhorn vägrar använda disken på en annan nod likadan',
    cause: '`usb-`-aliaset sitter i bryggan och är inte nodunikt - samma id kan peka på olika diskar.',
    fix: 'Matcha på diskens eget `ata-`/`nvme-`-alias. Använd `usb-` bara när inget annat finns.',
  },
  {
    symptom: 'Två diskposter med samma sökväg',
    cause: 'Diskens `longhorn-disk.cfg` har ett annat namn än nyckeln i Node-CR:n.',
    fix: 'Läs av nyckeln med `jq \'.spec.disks | keys\'` och behåll namnet - eller uppdatera cfg-filen.',
  },
  {
    symptom: '`blockdevice sda is in use by volume u-ssd-1`',
    cause: 'Talos håller kvar enheten så länge volymen finns i maskinconfigen.',
    fix: 'Ta bort UserVolumeConfig-dokumentet först, wipa, och lägg tillbaka det sedan.',
  },
  {
    symptom: '`... disks on node worker-3 are being syncing and please retry later`',
    cause: 'Longhorns webhook synkar spec och status och tillåter bara en ändring i taget.',
    fix: 'Vänta 30-60 sekunder och låt Flux göra ändringen i stället för en manuell patch.',
  },
  {
    symptom: 'Disken blir aldrig schemalagd trots att den är Ready',
    cause: '`allowScheduling: false` på disken (avsiktligt för USB-stickorna), eller 100 %+ schemalagt.',
    fix: 'Se procenten i diskvyn. Överprovisioneringen räknar nominell volymstorlek, inte faktisk användning.',
  },
  {
    symptom: 'En volym försvinner vid ominstallation av en nod',
    cause: 'Alla replikor låg på `default-disk-*` i `/var/lib/longhorn/`, som ligger på EPHEMERAL.',
    fix: 'Flytta volymen till en pool med dedikerad disk, eller återställ från backup.',
  },
]
</script>

<template>
  <UDashboardPanel id="dokumentation-lagring">
    <template #header>
      <UDashboardNavbar title="Lagring">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <UButton
            to="/diskar"
            variant="subtle"
            size="sm"
            icon="i-lucide-hard-drive"
          >
            Live-status
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-4 sm:p-6 space-y-6 max-w-4xl">
        <!-- Intro -->
        <UCard>
          <template #header>
            <div>
              <h1 class="text-xl font-semibold">Lagring</h1>
              <p class="text-sm text-muted mt-1">
                Klustret har ingen extern lagring: varje worker har egna diskar, och Longhorn
                replikerar mellan dem. Lagringen består av fyra lager som måste stämma med
                varandra - glappar ett av dem ser disken ut att finnas men går inte att använda.
              </p>
            </div>
          </template>

          <div class="flex flex-wrap gap-2">
            <UBadge color="neutral" variant="subtle">Talos v1.14.7</UBadge>
            <UBadge color="neutral" variant="subtle">Longhorn v1.12.1</UBadge>
            <UBadge color="neutral" variant="subtle">nio worker-noder</UBadge>
            <UBadge color="neutral" variant="subtle">XFS på alla datadiskar</UBadge>
            <UBadge color="success" variant="subtle">backup till Backblaze B2</UBadge>
          </div>
        </UCard>

        <!-- Lagren -->
        <UCard>
          <template #header>
            <h2 class="font-semibold">Så hänger lagret ihop</h2>
          </template>

          <div class="space-y-4 text-sm leading-6">
            <p class="text-muted">
              En PVC blir en Longhorn-volym, som blir replikor, som blir filer på en disk som
              Talos har formaterat och monterat. Varje pil nedåt är ett lager som ägs av en egen
              fil i Git.
            </p>

            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto leading-5">PVC i en app (storageClassName: longhorn-ssd)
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
Fysisk disk i /dev/disk/by-id/ata-...</pre>

            <div class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="text-left text-xs uppercase tracking-wide text-muted">
                  <tr class="border-b border-default">
                    <th class="py-2 pr-4 font-medium">Lager</th>
                    <th class="py-2 pr-4 font-medium">Ägs av</th>
                    <th class="py-2 pr-4 font-medium">Fil</th>
                    <th class="py-2 font-medium">Ansvar</th>
                  </tr>
                </thead>
                <tbody class="align-top">
                  <tr class="border-b border-default/50">
                    <td class="py-2 pr-4 font-medium">Talos</td>
                    <td class="py-2 pr-4 text-muted">cluster1</td>
                    <td class="py-2 pr-4 font-mono text-xs break-all">talos/patches/workers/&lt;nod&gt;/disks/*.yaml</td>
                    <td class="py-2 text-muted">Partitionera, formatera XFS, montera på /var/mnt/&lt;namn&gt;</td>
                  </tr>
                  <tr class="border-b border-default/50">
                    <td class="py-2 pr-4 font-medium">Longhorn-disk</td>
                    <td class="py-2 pr-4 text-muted">Flux</td>
                    <td class="py-2 pr-4 font-mono text-xs break-all">infrastructure-flux/components/longhorn-system/resources/node-&lt;nod&gt;.yaml</td>
                    <td class="py-2 text-muted">Peka ut sökvägen, sätta tagg, styra schemaläggning</td>
                  </tr>
                  <tr class="border-b border-default/50">
                    <td class="py-2 pr-4 font-medium">StorageClass</td>
                    <td class="py-2 pr-4 text-muted">Flux</td>
                    <td class="py-2 pr-4 font-mono text-xs break-all">.../longhorn-system/storageclass-*.yaml</td>
                    <td class="py-2 text-muted">Antal replikor och vilken tagg volymer får landa på</td>
                  </tr>
                  <tr>
                    <td class="py-2 pr-4 font-medium">PVC</td>
                    <td class="py-2 pr-4 text-muted">App-repot</td>
                    <td class="py-2 pr-4 font-mono text-xs">appens manifests</td>
                    <td class="py-2 text-muted">Beställer storlek och klass</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </UCard>

        <!-- EPHEMERAL -->
        <UCard>
          <template #header>
            <h2 class="font-semibold">EPHEMERAL är inte lagring</h2>
          </template>

          <div class="space-y-4 text-sm leading-6">
            <p class="text-muted">
              Longhorns standarddisk är <code>/var/lib/longhorn/</code>. På Talos ligger
              <code>/var</code> på <strong class="text-foreground">EPHEMERAL-partitionen</strong> -
              alltså systemdisken, samma disk som operativsystemet. En uppgradering rör den inte,
              men en ominstallation formaterar om den (<code>talosctl reset</code> har
              <code>--wipe-mode all</code> som default). Alla replikor som bara låg där är då borta.
            </p>

            <div class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="text-left text-xs uppercase tracking-wide text-muted">
                  <tr class="border-b border-default">
                    <th class="py-2 pr-4 font-medium">Sökväg</th>
                    <th class="py-2 pr-4 font-medium">Disk</th>
                    <th class="py-2 pr-4 font-medium">Överlever ominstallation?</th>
                    <th class="py-2 font-medium">Används till</th>
                  </tr>
                </thead>
                <tbody class="align-top">
                  <tr class="border-b border-default/50">
                    <td class="py-2 pr-4 font-mono text-xs">/var/lib/longhorn/</td>
                    <td class="py-2 pr-4 text-muted">Systemdisken (EPHEMERAL)</td>
                    <td class="py-2 pr-4 text-error">Nej</td>
                    <td class="py-2 text-muted">Bara det som får försvinna. <code>allowScheduling: false</code> överallt.</td>
                  </tr>
                  <tr>
                    <td class="py-2 pr-4 font-mono text-xs">/var/mnt/ssd-1</td>
                    <td class="py-2 pr-4 text-muted">Egen datadisk</td>
                    <td class="py-2 pr-4 text-success">Ja</td>
                    <td class="py-2 text-muted">Allt som ska överleva. Nyckeln <code>ssd-1</code> i Node-CR:n.</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p class="text-muted">
              Tre saker hindrar att data hamnar på EPHEMERAL igen: varje
              <code>default-disk-*</code> har <code>allowScheduling: false</code>,
              <code>createDefaultDiskLabeledNodes: true</code> gör att en ny nod inte får någon
              schemaläggbar standarddisk alls, och StorageClasserna väljer disk med tagg.
              Replikor som redan ligger där flyttas inte automatiskt - de måste skapas om.
            </p>
          </div>
        </UCard>

        <!-- Pooler -->
        <UCard>
          <template #header>
            <h2 class="font-semibold">Lagringspooler</h2>
          </template>

          <div class="space-y-4 text-sm leading-6">
            <p class="text-muted">
              En disk får en tagg (<code>ssd</code> eller <code>hdd</code>) i Node-CR:n.
              StorageClassens <code>diskSelector</code> väljer bara diskar med den taggen - det är
              så en volym hamnar i rätt pool utan att någon pekar ut en nod.
            </p>

            <div class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="text-left text-xs uppercase tracking-wide text-muted">
                  <tr class="border-b border-default">
                    <th class="py-2 pr-4 font-medium">Klass</th>
                    <th class="py-2 pr-4 font-medium">Tagg</th>
                    <th class="py-2 pr-4 font-medium">Replikor</th>
                    <th class="py-2 font-medium">Används till</th>
                  </tr>
                </thead>
                <tbody class="align-top">
                  <tr
                    v-for="pool in pools"
                    :key="pool.name"
                    class="border-b border-default/50 last:border-0"
                  >
                    <td class="py-2 pr-4 font-mono text-xs">{{ pool.name }}</td>
                    <td class="py-2 pr-4">
                      <UBadge
                        v-if="pool.selector === 'ssd' || pool.selector === 'hdd'"
                        size="sm"
                        :color="pool.selector === 'ssd' ? 'success' : 'warning'"
                        variant="subtle"
                      >
                        {{ pool.selector }}
                      </UBadge>
                      <span v-else class="text-xs text-muted">{{ pool.selector }}</span>
                    </td>
                    <td class="py-2 pr-4 font-mono text-xs">{{ pool.replicas }}</td>
                    <td class="py-2 text-muted">{{ pool.use }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p class="text-muted">
              Klassparametrarna gäller bara volymer som skapas efteråt:
              <code>StorageClass.spec.parameters</code> är immutable, och att ändra
              <code>numberOfReplicas</code> rör inte en volym som redan finns.
            </p>
          </div>
        </UCard>

        <!-- Lägg till disk -->
        <UCard>
          <template #header>
            <div>
              <h2 class="font-semibold">Lägg till en ny hårddisk</h2>
              <p class="text-sm text-muted mt-1">
                Två filer och en push. Ingenting skrivs direkt i klustret - Talos-patchen
                appliceras med <code>simon talos update config</code>, diskposten går via Flux.
              </p>
            </div>
          </template>

          <div class="space-y-6 text-sm leading-6">
            <!-- 1 -->
            <section>
              <h3 class="font-medium">1. Bestäm pool och hitta diskens by-id</h3>
              <p class="text-muted mt-1">
                En SSD/NVMe blir <code>ssd-N</code> med taggen <code>ssd</code>, en rotationsdisk
                blir <code>hdd-N</code> med taggen <code>hdd</code>. En USB-sticka blir
                <code>usb-N</code>: taggen <code>usb</code> och <code>allowScheduling: false</code>, eftersom
                flash inte ska bära replikor. Prefixet är kontraktet - generatorn
                (<code>talos/generate-longhorn-nodes.py</code>) och diskvyn sätter tagg och
                schemaläggning utifrån det, så en sticka som heter <code>ssd-N</code> blir
                felaktigt schemalagd. Läs av disken på noden - inte
                på din egen maskin:
              </p>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto">talosctl -n &lt;NOD-IP&gt; get disks
talosctl -n &lt;NOD-IP&gt; list /dev/disk/by-id</pre>
              <p class="text-muted mt-2">
                Välj <code>ata-</code> eller <code>nvme-</code>-aliaset. Det är diskens egen
                identitet. <code>usb-</code>-aliaset sitter i bryggan och kan finnas på flera noder
                och peka på helt olika diskar - det får bara användas när disken saknar eget alias.
              </p>
            </section>

            <!-- 2 -->
            <section>
              <h3 class="font-medium">2. Skapa Talos-patchen</h3>
              <p class="text-muted mt-1">
                En fil per volym, i nodens diskmapp:
              </p>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto">talos/patches/workers/&lt;NOD&gt;/disks/ssd-2.yaml

apiVersion: v1alpha1
kind: UserVolumeConfig
name: ssd-2
volumeType: disk
provisioning:
  diskSelector:
    match: "'/dev/disk/by-id/ata-...' in disk.symlinks"</pre>
              <p class="text-muted mt-2">
                <code>volumeType: disk</code> krävs av Talos v1.14 - annars kräver volymen
                <code>minSize</code>/<code>maxSize</code>, vilket skulle partitionera om en disk som
                redan har data. Volymen monteras alltid på <code>/var/mnt/&lt;name&gt;</code>.
              </p>
            </section>

            <!-- 3 -->
            <section>
              <h3 class="font-medium">3. Applicera och starta om noden</h3>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto">simon talos update config &lt;NOD&gt;
talosctl -n &lt;NOD-IP&gt; reboot --wait</pre>
              <p class="text-muted mt-2">
                Talos formaterar och monterar disken vid boot - patchen ensam räcker inte. Har noden
                inga pods som måste flyttas kan du starta om den direkt; annars låter du Longhorn
                evakuera först.
              </p>
            </section>

            <!-- 4 -->
            <section>
              <h3 class="font-medium">4. Verifiera att volymen blev rätt</h3>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto">talosctl -n &lt;NOD-IP&gt; get volumestatus u-ssd-2 -o yaml
talosctl -n &lt;NOD-IP&gt; get mounts | grep ssd-2</pre>
              <p class="text-muted mt-2">
                Förväntat: <code>phase: ready</code>, <code>filesystem: xfs</code> och rätt storlek.
                Står det <code>filesystem: gpt</code> eller <code>phase: failed</code> har disken
                gammalt innehåll - se "Disk med gammalt innehåll" nedan.
              </p>
            </section>

            <!-- 5 -->
            <section>
              <h3 class="font-medium">5. Deklarera disken i Longhorn</h3>
              <p class="text-muted mt-1">
                Lägg disken i nodens Node-CR. Standarddisken måste stå kvar i samma <code>spec</code>,
                annars skriver Longhorns manager över kartan:
              </p>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto">infrastructure-flux/components/longhorn-system/resources/node-&lt;NOD&gt;.yaml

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
      evictionRequested: false</pre>
              <p class="text-muted mt-2">
                Ny nod? Registrera filen i
                <code>resources/kustomization.yaml</code> också. Läs av standarddiskens nyckel med
                <code>jq '.spec.disks | keys'</code> i stället för att gissa - en felstavad nyckel
                skapar en ny diskpost i stället för att uppdatera den befintliga.
              </p>
            </section>

            <!-- 6 -->
            <section>
              <h3 class="font-medium">6. Pusha och låt Flux applicera</h3>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto">git -C ~/repos/infrastructure commit -am "feat(longhorn): disk ssd-2 på &lt;NOD&gt;"
git -C ~/repos/infrastructure push
flux reconcile kustomization flux-system --with-source</pre>
              <p class="text-muted mt-2">
                Node-CR:erna synkas av <code>resources</code>-steget, som ligger efter chartens CRD:er.
                De har <code>kustomize.toolkit.fluxcd.io/prune: disabled</code> - en borttagen Node-CR
                raderas inte, eftersom Longhorn då skulle glömma replikorna på disken.
              </p>
            </section>

            <!-- 7 -->
            <section>
              <h3 class="font-medium">7. Kontrollera i diskvyn</h3>
              <p class="text-muted mt-1">
                <NuxtLink to="/diskar" class="underline">Diskvyn</NuxtLink> visar de tre lagren per
                nod: vad Talos ser, vad som är monterat och vad Longhorn använder. Där syns också om
                en disk ligger i men saknar montering, eller om en Longhorn-post pekar på en sökväg
                som inte finns. Knappen "Lägg till" på en okonfigurerad disk genererar samma filer
                som stegen ovan.
              </p>
            </section>

            <!-- Gammalt innehåll -->
            <section class="rounded-md border border-default p-4">
              <h3 class="font-medium">Disk med gammalt innehåll</h3>
              <p class="text-muted mt-1">
                Har disken redan en partitionstabell eller ett gammalt
                <code>longhorn-disk.cfg</code> kan Talos inte formatera den. Ordningen är viktig:
                volymen måste bort ur maskinconfigen först, annars är enheten låst. Därefter wipas
                disken och volymen läggs tillbaka.
              </p>
              <pre class="mt-2 rounded-md bg-elevated p-3 text-xs overflow-x-auto"># 1. Ta bort UserVolumeConfig-dokumentet ur talos/patches/workers/&lt;NOD&gt;/disks/
# 2. Wipa datadisken (full sökväg krävs)
talosctl -n &lt;NOD-IP&gt; reset --graceful=false --reboot=true \
  --user-disks-to-wipe=/dev/sda --wipe-mode=user-disks --wait
# 3. Lägg tillbaka volymen och applicera configen
simon talos update config &lt;NOD&gt;</pre>
              <p class="text-error mt-2">
                Steg 2 tar noden ur klustret. Har disken replikor måste de flyttas först - en wipe
                raderar dem. Wipa aldrig en disk du inte vet är tom.
              </p>
            </section>
          </div>
        </UCard>

        <!-- Fallgropar -->
        <UCard>
          <template #header>
            <h2 class="font-semibold">Vanliga fallgropar</h2>
          </template>

          <div class="overflow-x-auto">
            <table class="w-full text-sm">
              <thead class="text-left text-xs uppercase tracking-wide text-muted">
                <tr class="border-b border-default">
                  <th class="py-2 pr-4 font-medium">Symtom</th>
                  <th class="py-2 pr-4 font-medium">Orsak</th>
                  <th class="py-2 font-medium">Åtgärd</th>
                </tr>
              </thead>
              <tbody class="align-top">
                <tr
                  v-for="pitfall in pitfalls"
                  :key="pitfall.symptom"
                  class="border-b border-default/50 last:border-0"
                >
                  <td class="py-2 pr-4"><code class="text-xs">{{ pitfall.symptom }}</code></td>
                  <td class="py-2 pr-4 text-muted">{{ pitfall.cause }}</td>
                  <td class="py-2 text-muted">{{ pitfall.fix }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </UCard>

        <!-- Verifiera -->
        <UCard>
          <template #header>
            <h2 class="font-semibold">Felsöka en disk</h2>
          </template>

          <div class="space-y-3 text-sm leading-6">
            <p class="text-muted">
              Kontrollera alltid båda lagren - ett fel i det ena ser ofta ut som ett fel i det andra.
            </p>
            <pre class="rounded-md bg-elevated p-3 text-xs overflow-x-auto"># Talos: finns volymen, är den XFS och var är den monterad?
talosctl -n &lt;NOD-IP&gt; get volumestatus u-&lt;namn&gt; -o yaml
talosctl -n &lt;NOD-IP&gt; get mounts

# Longhorn: ser noden disken, och får den replikor?
kubectl -n longhorn-system get nodes.longhorn.io &lt;NOD&gt; \
  -o json | jq '.status.diskStatus | map_values({storageMaximum, storageAvailable, conditions})'

# Vilka replikor ligger på noden just nu?
kubectl -n longhorn-system get replicas.longhorn.io -o wide | grep &lt;NOD&gt;

# Är backupen igång?
kubectl -n longhorn-system get backuptargets.longhorn.io</pre>
            <p class="text-muted">
              Longhorn-replikering är redundans, inte backup. Tre replikor i samma kluster skyddar
              mot att en disk dör - inte mot att en nod installeras om eller att en PVC raderas.
              Den nattliga backupen till Backblaze B2 är därför inte valfri för pooler med en replika.
            </p>
          </div>
        </UCard>

        <!-- Läs vidare -->
        <UCard>
          <template #header>
            <h2 class="font-semibold">Läs vidare</h2>
          </template>

          <ul class="space-y-2 text-sm">
            <li>
              <NuxtLink to="/diskar" class="underline">Diskvyn</NuxtLink>
              <span class="text-muted"> - live-status för alla tre lagren, och flödet som genererar
                filerna när du lägger till en disk.</span>
            </li>
            <li>
              <a
                href="https://github.com/simonbrundin/infrastructure/blob/main/docs/add-disk-to-longhorn.md"
                target="_blank"
                rel="noopener"
                class="underline"
              >Diskguiden i infrastruktur-repot</a>
              <span class="text-muted"> - hela proceduren med felsökning och återställning efter
                ominstallation.</span>
            </li>
            <li>
              <a
                href="https://github.com/simonbrundin/infrastructure/blob/main/infrastructure-flux/components/longhorn-system/README.md"
                target="_blank"
                rel="noopener"
                class="underline"
              >Longhorn-komponentens README</a>
              <span class="text-muted"> - varför poolerna ser ut som de gör, backup-targeten och
                kända svagheter.</span>
            </li>
          </ul>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
