import { invalidRequest, unavailable } from './contract.ts'
import type { Command, Result } from './contract.ts'

type Transport = (channel: string, payload: unknown) => Promise<unknown>

/** Validates both ends of a call before it can leave the preload bridge. */
export async function invoke<Input, Output>(
  transport: Transport,
  command: Command<Input, Output>,
  payload: unknown,
): Promise<Result<Output>> {
  const input = command.request.safeParse(payload)
  if (!input.success) return invalidRequest

  try {
    const raw = await transport(command.channel, input.data)
    const output = command.response.safeParse(raw)
    return output.success ? output.data : unavailable
  } catch {
    return unavailable
  }
}
