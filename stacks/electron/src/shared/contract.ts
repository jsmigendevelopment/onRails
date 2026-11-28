import { z } from 'zod'

const failureSchema = z.strictObject({
  ok: z.literal(false),
  error: z.enum(['invalid-request', 'desktop-unavailable']),
})

export type Failure = z.infer<typeof failureSchema>
export type Result<T> = { ok: true; data: T } | Failure
export type Command<Input, Output> = {
  channel: string
  request: z.ZodType<Input>
  response: z.ZodType<Result<Output>>
}

function command<Input, Output>(
  channel: string,
  request: z.ZodType<Input>,
  data: z.ZodType<Output>,
): Command<Input, Output> {
  return {
    channel,
    request,
    response: z.discriminatedUnion('ok', [z.strictObject({ ok: z.literal(true), data }), failureSchema]),
  }
}

const appInfo = z.strictObject({ name: z.string().min(1), version: z.string().min(1) })
const externalLink = z.strictObject({ destination: z.literal('electron-security') })

export const commands = {
  appInfo: command('desktop:app-info', z.strictObject({}), appInfo),
  openLink: command('desktop:open-link', externalLink, z.strictObject({})),
}

export interface DesktopApi {
  appInfo(): Promise<Result<z.infer<typeof appInfo>>>
  openLink(destination: z.infer<typeof externalLink>['destination']): Promise<Result<object>>
}

export const invalidRequest: Failure = { ok: false, error: 'invalid-request' }
export const unavailable: Failure = { ok: false, error: 'desktop-unavailable' }
