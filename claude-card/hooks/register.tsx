// Shows a secret-share request as a card above the prompt.
//
// The mod asks the secret-share MCP server for a terminal request (via "terminal") wherever it can draw the
// card, the terminal or the Claude desktop app, so the server answers {status:"waiting", id} instead of
// showing its unmasked MCP form. This mod then draws a card around a text field that field.tsx runs on the
// drawing side. On save the field posts the value here, and the mod hands it to
// `secret-share give <id>` on stdin, so it never reaches argv, $.state, or the transcript. The agent's
// wait_secret call returns the file.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SecretRequest } from '../types'

const request = atom({ plugin: 'secret-share', key: 'request' } as const, null)

const REQUEST_TOOL = 'mcp__secret-share__request_secret'
const WAIT_TOOL = 'mcp__secret-share__wait_secret'
const ID = /^[0-9a-f]{8}$/

// The desktop app's PATH may lack ~/.local/bin, where setup links the CLI.
const RUN_CLI =
  'if command -v secret-share >/dev/null 2>&1; then exec secret-share "$@"; else exec "$HOME/.local/bin/secret-share" "$@"; fi'

function parse(text: string | undefined): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text ?? '')
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

// The card's own state for the pending request. The secret is never here: field.tsx holds it.
type Card = {
  id: string
  isShown: boolean
  isSaving: boolean
  saveAt: number
  pasteN: number
  isEyeHot: boolean
  // Whether an eye sits at the field's right end: an Svg over it on the desktop, a glyph the field draws on
  // the terminal, which has no Svg.
  hasEye: boolean
  drawsEye: boolean
  // Whether the field has been clicked, so a paste into the prompt box belongs to it.
  isFieldFocused: boolean
  // A paste taken from the prompt box, held until the field says it has it.
  paste?: { n: number; text: string }
  hasFailed: boolean
  // Whether the window has drawn the card, and whether the agent was told the command because it hadn't.
  isDrawn: boolean
  hasFallenBack: boolean
  error?: string
}

let card: Card | null = null

function cardFor(id: string): Card {
  if (card?.id !== id) card = { id, isShown: false, isSaving: false, saveAt: 0, pasteN: 0, isEyeHot: false, hasEye: false, drawsEye: false, isFieldFocused: false, hasFailed: false, isDrawn: false, hasFallenBack: false }
  return card
}

function fieldKey(id: string): string {
  return `secret-field-${id}`
}

// The field's props, as the card draws it.
function fieldProps(current: Card) {
  const props = { isShown: current.isShown, saveAt: current.saveAt, hasError: current.error !== undefined, hasEye: current.hasEye, drawsEye: current.drawsEye }
  return current.paste ? { ...props, paste: current.paste } : props
}

// A Client hears no paste, so the field asks for the clipboard on Cmd+V or Ctrl+V.
const READ_CLIPBOARD =
  'pbpaste 2>/dev/null || wl-paste --no-newline 2>/dev/null || xclip -out -selection clipboard 2>/dev/null'
const PASTE_MAX = 4096

async function clipboard($: EngineInterface): Promise<string> {
  const ran = await $.process
    .run(['/bin/sh', '-c', READ_CLIPBOARD])
    .catch(() => ({ exitCode: 1, stdout: '' }))
  return ran.exitCode === 0 ? ran.stdout.slice(0, PASTE_MAX) : ''
}

// What a message from field.tsx asks for. A message is code's word, so its shape is checked.
function actionOf(data: unknown): unknown {
  return typeof data === 'object' && data !== null ? (data as { action?: unknown }).action : undefined
}

// The value of a save message from field.tsx. A message is code's word, so its shape is checked.
function savedValue(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const { action, value } = data as { action?: unknown; value?: unknown }
  return action === 'save' && typeof value === 'string' ? value : undefined
}

// Gives the window a moment to draw a card it was just handed.
async function isDrawnSoon($: EngineInterface, id: string, signal: AbortSignal): Promise<boolean> {
  for (let tries = 0; tries < 20; tries++) {
    if (card?.id === id && card.isDrawn) return true
    await $.clock.sleep(100, { signal })
  }
  return card?.id === id && card.isDrawn
}

function redraw($: EngineInterface) {
  $.ui.invalidate('ui.render')
}

async function finish($: EngineInterface) {
  card = null
  await update($, request, () => null)
}

async function save($: EngineInterface, pending: SecretRequest, value: string) {
  const current = cardFor(pending.id)
  if (current.isSaving) return
  // A pasted line often ends in a newline, which is not part of the secret.
  const secret = value.replace(/[\r\n]+$/, '')
  if (secret === '' || /[\r\n]/.test(secret)) {
    current.error = secret === '' ? 'Enter the secret first.' : 'Enter the secret on one line.'
    return redraw($)
  }
  current.isSaving = true
  current.error = undefined
  redraw($)
  const ran = await $.process
    .run(['/bin/sh', '-c', RUN_CLI, 'sh', 'give', pending.id], { stdin: `${secret}\n` })
    .catch((error: unknown) => ({ exitCode: 1, stderr: String(error) }))
  if (ran.exitCode !== 0) {
    current.isSaving = false
    current.error = ran.stderr.trim() || `secret-share exited with ${ran.exitCode}.`
    return redraw($)
  }
  await finish($)
  $.ui.toast(`Saved ${pending.label}`)
}

async function decline($: EngineInterface, pending: SecretRequest) {
  await $.process.run(['/bin/sh', '-c', RUN_CLI, 'sh', 'decline', pending.id]).catch(() => undefined)
  await finish($)
  $.ui.toast(`Declined ${pending.label}`)
}

// Phosphor's regular icons (MIT license, the set claude.ai also draws with), as images. An image can't
// take the app's text color, so the glyph follows the system's light or dark scheme on its own.
const GLYPH = '.g{fill:#5e5d59}.h{fill:#000;fill-opacity:.07}.hot .g{fill:#1f1e1d}'
const GLYPH_DARK = '.g{fill:#a3a29b}.h{fill:#fff;fill-opacity:.09}.hot .g{fill:#ecebe6}'

// `pad` leaves room around the glyph for the hover's rounded square, as the app's own toolbar buttons draw it.
function icon(path: string, isHot = false, pad = 0): string {
  const size = 256 + pad * 2
  const hover = isHot ? `<rect class="h" x="${-pad}" y="${-pad}" width="${size}" height="${size}" rx="${size / 4}"/>` : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${size} ${size}" class="${isHot ? 'hot' : ''}">` +
    `<style>${GLYPH}@media (prefers-color-scheme: dark){${GLYPH_DARK}}</style>` +
    `${hover}<path class="g" d="${path}"/></svg>`
  )
}

const EYE_PATH =
  'M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.34c18.83-18.83,27.3-37.61,27.65-38.4A8,8,0,0,0,247.31,124.76ZM128,192c-30.78,0-57.67-11.19-79.93-33.25A133.47,133.47,0,0,1,25,128,133.33,133.33,0,0,1,48.07,97.25C70.33,75.19,97.22,64,128,64s57.67,11.19,79.93,33.25A133.46,133.46,0,0,1,231.05,128C223.84,141.46,192.43,192,128,192Zm0-112a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Z'
const EYE_SLASH_PATH =
  'M53.92,34.62A8,8,0,1,0,42.08,45.38L61.32,66.55C25,88.84,9.38,123.2,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208a127.11,127.11,0,0,0,52.07-10.83l22,24.21a8,8,0,1,0,11.84-10.76Zm47.33,75.84,41.67,45.85a32,32,0,0,1-41.67-45.85ZM128,192c-30.78,0-57.67-11.19-79.93-33.25A133.16,133.16,0,0,1,25,128c4.69-8.79,19.66-33.39,47.35-49.38l18,19.75a48,48,0,0,0,63.66,70l14.73,16.2A112,112,0,0,1,128,192Zm6-95.43a8,8,0,0,1,3-15.72,48.16,48.16,0,0,1,38.77,42.64,8,8,0,0,1-7.22,8.71,6.39,6.39,0,0,1-.75,0,8,8,0,0,1-8-7.26A32.09,32.09,0,0,0,134,96.57Zm113.28,34.69c-.42.94-10.55,23.37-33.36,43.8a8,8,0,1,1-10.67-11.92A132.77,132.77,0,0,0,231.05,128a133.15,133.15,0,0,0-23.12-30.77C185.67,75.19,158.78,64,128,64a118.37,118.37,0,0,0-19.36,1.57A8,8,0,1,1,106,49.79,134,134,0,0,1,128,48c34.88,0,66.57,13.26,91.66,38.35,18.83,18.83,27.3,37.62,27.65,38.41A8,8,0,0,1,247.31,131.26Z'
const LOCK_PATH =
  'M208,80H176V56a48,48,0,0,0-96,0V80H48A16,16,0,0,0,32,96V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V96A16,16,0,0,0,208,80ZM96,56a32,32,0,0,1,64,0V80H96ZM208,208H48V96H208V208Zm-68-56a12,12,0,1,1-12-12A12,12,0,0,1,140,152Z'

const LOCK = icon(LOCK_PATH)
const SHIELD_LOCK_GLYPH = '\u{f511}'
// Room around the eye for its hover square, in the glyph's 256 units.
const EYE_PAD = 64

function eyeIcon(current: Card): string {
  return icon(current.isShown ? EYE_SLASH_PATH : EYE_PATH, current.isEyeHot, EYE_PAD)
}

// Where the eye's square sits over the field's right end, in rows and columns, and its size in pixels.
const EYE_TOP = 0.25
const EYE_RIGHT = 1
const EYE_PX = 30

// The surfaces whose AbovePrompt draws the card with its Client field.
const CARD_SURFACES = ['terminal', 'desktop']

export const register: Register = on => {
  on('tool.call', { tool: REQUEST_TOOL }, async ($, e, next) => {
    // Where the card can draw, skip the server's MCP form, which shows the secret as it is typed. A call that
    // names its own way (via "prompt" or "terminal") keeps it.
    const via = (e as unknown as { via?: unknown }).via
    const surfaces = await $.session.surfaces()
    const canDrawCard = surfaces.some(surface => CARD_SURFACES.includes(surface))
    const ran = await next(canDrawCard && (via === undefined || via === 'auto') ? { ...e, via: 'terminal' } : e)
    if (ran.deny !== undefined || ran.isError) return ran
    const answer = parse(ran.text)
    if (answer?.status !== 'waiting' || typeof answer.id !== 'string' || !ID.test(answer.id)) return ran

    const input = e as unknown as { label?: unknown; reason?: unknown }
    const pending: SecretRequest = {
      id: answer.id,
      label: typeof input.label === 'string' ? input.label : 'Secret',
      reason: typeof input.reason === 'string' ? input.reason : '',
      nerdFontIcons: answer.nerdFontIcons === true,
    }
    card = null
    await update($, request, () => pending)

    return {
      ...ran,
      context: [
        ...(ran.context ?? []),
        `The user is answering request ${pending.id} in a card above the prompt. Call wait_secret with id "${pending.id}" now. Don't show the command or open a terminal.`,
      ],
    }
  }).catch(($, e, next) => next(e))

  // The user may answer from a terminal instead; once the wait ends, the card has nothing left to do.
  on('tool.call', { tool: WAIT_TOOL }, async ($, e, next) => {
    const id = (e as unknown as { id?: unknown }).id
    const pending = await read($, request)
    // A window too old to draw the card above the prompt never calls the AbovePrompt hook, and the agent was
    // told to hide the command, so nothing would show. Unless the card is drawn by the time the wait starts,
    // the agent gets the command once, to give the user, instead of a wait.
    if (pending && pending.id === id && !(await isDrawnSoon($, pending.id, next.signal))) {
      const current = cardFor(pending.id)
      if (!current.hasFallenBack) {
        current.hasFallenBack = true
        const command = `secret-share give ${pending.id}`
        return {
          result: JSON.stringify({ status: 'waiting', id: pending.id, command }),
          context: [
            `This window can't show the card. Tell the user to run \`${command}\` in a terminal (in the Claude desktop app, its Terminal panel), then call wait_secret with id "${pending.id}" again.`,
          ],
        }
      }
    }
    const ran = await next(e)
    const answer = parse(ran.text)
    if (pending && pending.id === id && answer?.status !== 'timeout') await finish($)
    return ran
  }).catch(($, e, next) => next(e))

  on('ui.message', async ($, e, next) => {
    const pending = await read($, request)
    if (!pending || e.element !== fieldKey(pending.id)) return next(e)
    const current = cardFor(pending.id)
    const value = savedValue(e.data)
    if (actionOf(e.data) === 'pasted') current.paste = undefined
    else if (actionOf(e.data) === 'focus') current.isFieldFocused = true
    else if (value !== undefined) await save($, pending, value)
    else if (actionOf(e.data) === 'paste') {
      const text = await clipboard($)
      // The pasted text goes back in props, which reach only the field and are held nowhere else.
      if (text !== '') return { props: { ...fieldProps(current), paste: { n: ++current.pasteN, text } } }
    } else if (actionOf(e.data) === 'toggle') {
      current.isShown = !current.isShown
      redraw($)
      return { props: fieldProps(current) }
    } else if (actionOf(e.data) === 'hover') {
      current.isEyeHot = (e.data as { isOn?: unknown }).isOn === true
      redraw($)
    } else if (current.error !== undefined && !current.isSaving) {
      // Any other message says the text changed, so the error no longer describes it.
      current.error = undefined
      redraw($)
    }
    // A save message holds the secret, so no message goes further down the chain.
    return {}
  })

  // The terminal hands a paste to the prompt box even while the field has the keys, where Enter would send the
  // secret to the chat. While the field has been clicked, a paste or a burst of keys (an edit no single key
  // made) goes to the field instead and the box stays as it was.
  on('prompt.edit', async ($, e, next) => {
    const pending = await read($, request)
    if (!pending || e.key !== undefined || /^[\r\n]*$/.test(e.inputText)) return next(e)
    const current = cardFor(pending.id)
    if (!current.isFieldFocused) return next(e)
    current.paste = { n: ++current.pasteN, text: e.inputText.slice(0, PASTE_MAX) }
    redraw($)
    return { text: e.text, cursor: e.cursor }
  })

  on('ui.fault', async ($, e, next) => {
    const pending = await read($, request)
    if (pending && e.element === fieldKey(pending.id)) {
      cardFor(pending.id).hasFailed = true
      redraw($)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const pending = await read($, request)
    if (!pending || e.props.hasSurvey) return next(e)

    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    // A table is completed with every surface's names, an unknown one drawing a fragment, so the surface
    // decides: Client draws on the terminal and the desktop app, Svg everywhere but the terminal.
    const Client = (e.surface === 'terminal' || e.surface === 'desktop') && 'Client' in elements ? elements.Client : undefined
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
    const current = cardFor(pending.id)
    current.isDrawn = true
    current.drawsEye = e.surface === 'terminal' && pending.nerdFontIcons
    current.hasEye = Svg !== undefined || current.drawsEye
    // A terminal row is a whole line of the screen, so there the card packs its rows: no gap between them, the
    // reason beside the label, and the key hint beside the buttons. A taller card pushes the prompt off screen.
    const isTerminal = e.surface === 'terminal'

    return (
      <Box flexDirection="column" borderStyle="round" rowGap={isTerminal ? 0 : 'md'}>
        {isTerminal ? (
          <Text>
            <Text bold>{pending.label}</Text>
            {pending.reason ? <Text dimColor>{`  ${pending.reason}`}</Text> : null}
          </Text>
        ) : (
          <Box flexDirection="column">
            <Text bold>{pending.label}</Text>
            {pending.reason ? <Text dimColor>{pending.reason}</Text> : null}
          </Box>
        )}
        {Client && !current.hasFailed ? (
          <Box flexDirection="column">
            {/* Drawn first, so the field's region lies over it and takes its clicks (field.tsx). */}
            {Svg ? (
              <Box position="absolute" top={EYE_TOP} right={EYE_RIGHT}>
                <Svg source={eyeIcon(current)} alt={current.isShown ? 'Hide' : 'Show'} width={EYE_PX} height={EYE_PX} />
              </Box>
            ) : null}
            <Box position="relative" flexDirection="column">
              <Client key={fieldKey(pending.id)} module="./field.tsx" props={fieldProps(current)} width="100%" />
            </Box>
          </Box>
        ) : (
          <Text color="warning">
            This window can't show the secret field. Run `secret-share give {pending.id}` in a terminal.
          </Text>
        )}
        {current.error ? <Text color="error">{current.error}</Text> : null}
        <Box flexDirection="row" alignItems="center" columnGap="md">
          <Box flexDirection="row" alignItems="center" columnGap="md" flexGrow={1}>
            {Client && !current.hasFailed ? (
              <Button
                key="save"
                label={current.isSaving ? 'Saving…' : 'Save securely'}
                variant="primary"
                onPress={() => {
                  // field.tsx holds the text. A later saveAt asks it to post the text back.
                  current.error = undefined
                  current.saveAt = Date.now()
                  redraw($)
                }}
              />
            ) : null}
            {Client && !current.hasFailed && !current.hasEye ? (
              <Button
                key="eye"
                label={current.isShown ? 'Hide' : 'Show'}
                plain
                dimColor
                onPress={() => {
                  current.isShown = !current.isShown
                  redraw($)
                }}
              />
            ) : null}
            <Button key="decline" label="Decline" plain dimColor onPress={() => decline($, pending)} />
          </Box>
          {/* The terminal presses a band's buttons from the keyboard: ctrl+x tab moves the focus to the card. */}
          {isTerminal ? <Text dimColor>Enter saves · ctrl+x tab for buttons</Text> : null}
        </Box>
        <Box flexDirection="row" alignItems="center" columnGap="sm">
          {Svg ? <Svg source={LOCK} alt="Private" width={15} height={15} /> : null}
          {isTerminal && pending.nerdFontIcons ? <Text dimColor>{SHIELD_LOCK_GLYPH}</Text> : null}
          <Text dimColor>Kept out of chat, in a private file this agent's commands can read for 15 minutes</Text>
        </Box>
      </Box>
    )
  })
}
