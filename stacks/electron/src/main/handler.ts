import { invalidRequest, unavailable } from '../shared/contract.ts'
import type { Command, Result } from '../shared/contract.ts'

/** Rejects unknown senders and malformed messages before calling a privileged handler. */
export async function handle<Input, Output>(
  command: Command<Input, Output>,
  trusted: boolean,
  payload: unknown,
  action: (input: Input) => Output | Promise<Output>,
): Promise<Result<Output>> {
  if (!trusted) return invalidRequest
  const input = command.request.safeParse(payload)
  if (!input.success) return invalidRequest

  try {
    const data = await action(input.data)
    const output = command.response.safeParse({ ok: true, data })
    return output.success ? output.data : unavailable
  } catch {
    return unavailable
  }
}
