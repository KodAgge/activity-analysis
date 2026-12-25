/** Why a chart lacks some of its data: its request is on its way, or `text` says how it failed or what is missing. */
export interface ChartStatus {
  text: string
  loading: boolean
}

/** What a chart says in a line of its own: a status that stays, not one that goes when the answer arrives. */
export function settledText(status: ChartStatus | null): string | null {
  return status === null || status.loading ? null : status.text
}
