/** The number of the bar's "Agent" button (dec. 236): what waits for the person; "" if there is nothing. */
export const agentCount = (tray: string): string => /class="rq-count"[^>]*>([^<]*)</.exec(tray)?.[1] ?? "";
