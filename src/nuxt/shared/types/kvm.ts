// Typer för KVM-vyn: HDMI-switchen (styrs av kvm-api.py på PXE-Pi:n) och
// PicoKVM som visar skärmen.

export interface KvmComputer {
  name: string
  port: number
}

export interface KvmComputersResponse {
  ok: boolean
  computers: KvmComputer[]
  active: number | null
  error?: string
}

export interface KvmSwitchResponse {
  ok: boolean
  requested: number | null
  active: number | null
  error?: string
}

export interface KvmAutologinTokenResponse {
  ok: boolean
  token?: string
  error?: string
}
