import { readTalosIdentity } from "./talosIdentity";
import { TALOS_NODES } from "./talos";

/**
 * Direkt gRPC mot Talos MachineService.
 *
 * COSI (`talosctl get`) saknar kumulativa byte-räknare för disk och nätverk
 * - de finns bara i `MachineService/DiskStats` och
 * `MachineService/NetworkDeviceStats`. `/proc` går inte att läsa med
 * `os:reader`/`os:operator`.
 *
 * Protobuf-definitionen nedan är en utdragning av Talos `machine.proto` med
 * bara de meddelanden och fält som behövs - inga runtime-beroenden till
 * Talos källkod.
 */
const MACHINE_PROTO = `
syntax = "proto3";

package machine;

message Empty {}

message DiskStat {
  string name = 1;
  uint64 read_completed = 2;
  uint64 read_sectors = 4;
  uint64 write_completed = 6;
  uint64 write_sectors = 8;
}

message DiskStats {
  DiskStat total = 2;
  repeated DiskStat devices = 3;
}

message DiskStatsResponse {
  repeated DiskStats messages = 1;
}

message NetDev {
  string name = 1;
  uint64 rx_bytes = 2;
  uint64 tx_bytes = 10;
}

message NetworkDeviceStats {
  NetDev total = 2;
  repeated NetDev devices = 3;
}

message NetworkDeviceStatsResponse {
  repeated NetworkDeviceStats messages = 1;
}

service MachineService {
  rpc DiskStats(Empty) returns (DiskStatsResponse);
  rpc NetworkDeviceStats(Empty) returns (NetworkDeviceStatsResponse);
}
`;

/** Ett anrop till MachineService. */
type MachineCall = (
	request: unknown,
	callback: (error: Error | null, response: unknown) => void,
) => void;

interface MachineClient {
	DiskStats: MachineCall;
	NetworkDeviceStats: MachineCall;
}

type MachineServiceConstructor = new (
	address: string,
	credentials: unknown,
	options: Record<string, unknown>,
) => MachineClient;

/** Kumulativa räknare från en nod. */
export interface MachineCounters {
	/** Sektorer läsna från disk sedan start. */
	readSectors: number;
	/** Sektorer skrivna till disk sedan start. */
	writeSectors: number;
	/** Bytes mottagna på nätverket sedan start. */
	rxBytes: number;
	/** Bytes skickade på nätverket sedan start. */
	txBytes: number;
}

interface MachineGrpc {
	service: MachineServiceConstructor;
	credentials: typeof import("@grpc/grpc-js").credentials;
}

let grpcPromise: Promise<MachineGrpc | null> | undefined;

/** Laddar gRPC-biblioteket och bygger service-definitionen. */
async function loadMachineGrpc(): Promise<MachineGrpc | null> {
	grpcPromise ??= (async () => {
		const [grpc, protoLoader, protobuf] = await Promise.all([
			import("@grpc/grpc-js"),
			import("@grpc/proto-loader"),
			import("protobufjs"),
		]);

		const root = new protobuf.default.Root();
		protobuf.default.parse(MACHINE_PROTO, root);
		root.resolveAll();

		const definition = protoLoader.fromJSON(root.toJSON(), {
			keepCase: true,
			longs: String,
			enums: String,
			defaults: true,
			oneofs: true,
		});

		// SAFETY: definitionen byggs av MACHINE_PROTO ovan, så paketet innehåller
		// exakt tjänsten "machine.MachineService".
		const packageDefinition = grpc.loadPackageDefinition(
			definition,
		) as unknown as { machine?: { MachineService?: unknown } };

		const service = packageDefinition.machine?.MachineService;

		if (!service) {
			return null;
		}

		return {
			// SAFETY: serviceklienten kommer från MACHINE_PROTO ovan och har
			// metoderna DiskStats och NetworkDeviceStats med unäria anrop.
			service: service as MachineServiceConstructor,
			credentials: grpc.credentials,
		};
	})();

	return grpcPromise;
}

const clients = new Map<string, Promise<MachineClient | null>>();

/** Skapar (och cachar) en gRPC-klient för en nod. */
async function getClient(nodeIp: string): Promise<MachineClient | null> {
	const cached = clients.get(nodeIp);
	if (cached) {
		return cached;
	}

	const pending = (async () => {
		const identity = readTalosIdentity();
		const grpc = await loadMachineGrpc();

		if (!identity || !grpc) {
			return null;
		}

		const node = TALOS_NODES.find((entry) => entry.ip === nodeIp);

		return new grpc.service(
			`${nodeIp}:50000`,
			grpc.credentials.createSsl(identity.ca, identity.key, identity.crt),
			{
				// TLS SNI får inte vara en IP-adress - använd nodens
				// certifikatnamn istället.
				"grpc.ssl_target_name_override": node?.id ?? nodeIp,
			},
		);
	})();

	clients.set(nodeIp, pending);

	return pending;
}

/** Anropar en MachineService-metod och returnerar `total`-meddelandet. */
async function callTotal(
	client: MachineClient,
	method: "DiskStats" | "NetworkDeviceStats",
): Promise<Record<string, unknown> | null> {
	return new Promise((resolve) => {
		client[method]({}, (error, response) => {
			if (error) {
				console.error(`Talos ${method} failed:`, error.message);
				resolve(null);
				return;
			}

			const messages = (
				response as { messages?: { total?: Record<string, unknown> }[] }
			)?.messages;

			resolve(messages?.[0]?.total ?? null);
		});
	});
}

/**
 * Kumulativa disk- och nätverksräknare för en nod.
 *
 * Returnerar null om något av anropen misslyckas - då ska baslinjen behållas
 * så att nästa lyckade mätning räknar ut rätt genomströmning.
 */
export async function getMachineCounters(
	nodeIp: string,
): Promise<MachineCounters | null> {
	const client = await getClient(nodeIp);
	if (!client) {
		return null;
	}

	const [disk, network] = await Promise.all([
		callTotal(client, "DiskStats"),
		callTotal(client, "NetworkDeviceStats"),
	]);

	if (!disk || !network) {
		return null;
	}

	return machineCounters(disk, network);
}

/** Gör om ett MachineService-svar till räknare. */
export function machineCounters(
	diskTotal: Record<string, unknown>,
	networkTotal: Record<string, unknown>,
): MachineCounters {
	return {
		readSectors: Number(diskTotal.readSectors ?? 0),
		writeSectors: Number(diskTotal.writeSectors ?? 0),
		rxBytes: Number(networkTotal.rxBytes ?? 0),
		txBytes: Number(networkTotal.txBytes ?? 0),
	};
}
