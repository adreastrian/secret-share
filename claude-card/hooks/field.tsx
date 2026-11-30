// The secret's text field, drawn here from Box and Text so it can fill the card. The app's Input stays
// about 20 characters wide whatever holds it.
//
// A click gives the field the keys. The text lives in this module's local state, on the drawing side;
// register.tsx gets it only in the save message. A Client hears no paste, so Cmd+V or Ctrl+V asks
// register.tsx to read the clipboard, and the text comes back in the next props.
//
// register.tsx draws the eye icon behind this region's right end. A Button there would bring the app's
// hover background, wider than the icon, so this region takes the clicks and the hover for it.
import type { ClientKeyEvent, ClientModule } from 'claude-code'

type Props = { isShown: boolean; saveAt: number; hasError: boolean; hasEye: boolean; drawsEye: boolean; paste?: { n: number; text: string } }

type State = {
  text: string
  caret: number
  // Cmd+A selected the whole text: the next key replaces or clears it.
  isAll: boolean
  isFocused: boolean
  isCaretOn: boolean
  isOverEye: boolean
  saveAt: number
  pasteN: number
}

const BULLET = '•'
const BLINK_MS = 530
// The columns the border and padding take from the text, and the eye over the right end where it is drawn.
const CHROME = 4
const CHROME_EYE = 9
// The terminal has no Svg, so there the field draws the eye itself: Nerd Font Octicons, the family of the
// shield-lock glyph the server's MCP form shows. A space each side of it.
const EYE_GLYPH = '\u{f441}'
const EYE_CLOSED_GLYPH = '\u{f4c5}'
const CHROME_GLYPH = 7
// The columns at the region's right end that count as the eye. The terminal draws none: the card shows a
// Show button instead, and the whole region is text.
const EYE_COLS = 5

function insert(state: State, typed: string): State {
  const text = state.isAll ? '' : state.text
  const caret = state.isAll ? 0 : state.caret
  return { ...state, text: text.slice(0, caret) + typed + text.slice(caret), caret: caret + typed.length, isAll: false }
}

// Keys that arrive by name. Any other key is typed text: several characters at once when the terminal folds
// a burst of keys or a paste into one event.
const NAMED_KEYS = new Set(['up', 'down', 'left', 'right', 'return', 'tab', 'backspace', 'delete', 'escape', 'pageup', 'pagedown', 'home', 'end', 'insert', 'space'])
const F_KEY = /^f\d{1,2}$/

// The text a key event types, or undefined for a named key. A pasted line often ends in a newline, which is
// not part of the secret; any other control character makes the event no text.
function typedText(key: string): string | undefined {
  if (NAMED_KEYS.has(key) || F_KEY.test(key)) return undefined
  const text = key.replace(/[\r\n]+$/, '')
  return text !== '' && !/[\u0000-\u001f\u007f]/.test(text) ? text : undefined
}

function onKey(state: State, key: ClientKeyEvent): State | 'save' | 'paste' | undefined {
  const isCommand = key.meta || key.ctrl
  const end = state.text.length
  switch (key.key) {
    case 'return':
      return 'save'
    case 'backspace':
      if (state.isAll) return { ...state, text: '', caret: 0, isAll: false }
      if (isCommand) return { ...state, text: state.text.slice(state.caret), caret: 0 }
      if (state.caret === 0) return undefined
      return { ...state, text: state.text.slice(0, state.caret - 1) + state.text.slice(state.caret), caret: state.caret - 1 }
    case 'delete':
      if (state.isAll) return { ...state, text: '', caret: 0, isAll: false }
      return { ...state, text: state.text.slice(0, state.caret) + state.text.slice(state.caret + 1) }
    case 'left':
      return { ...state, caret: isCommand || state.isAll ? 0 : Math.max(0, state.caret - 1), isAll: false }
    case 'right':
      return { ...state, caret: isCommand || state.isAll ? end : Math.min(end, state.caret + 1), isAll: false }
    case 'home':
    case 'up':
      return { ...state, caret: 0, isAll: false }
    case 'end':
    case 'down':
      return { ...state, caret: end, isAll: false }
    case 'space':
      return insert(state, ' ')
  }
  if (isCommand) {
    if (key.key === 'a') return { ...state, isAll: state.text !== '' }
    if (key.key === 'v') return 'paste'
    if (key.key === 'u') return { ...state, text: state.text.slice(state.caret), caret: 0, isAll: false }
    // Copy and cut would put the secret on the clipboard, so they do nothing.
    return undefined
  }
  const typed = typedText(key.key)
  return typed === undefined ? undefined : insert(state, typed)
}

const Field: ClientModule<Props, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  let state: State = surface.state ?? {
    text: '',
    caret: 0,
    isAll: false,
    isFocused: false,
    isCaretOn: true,
    isOverEye: false,
    saveAt: props.saveAt,
    pasteN: props.paste?.n ?? 0,
  }

  if (surface.state === undefined) {
    surface.setState(state)
    surface.every(BLINK_MS, () => {
      const held = surface.state
      if (held?.isFocused && surface.isWindowFocused) surface.setState({ ...held, isCaretOn: !held.isCaretOn })
    })
    surface.onPointer(event => {
      const held = surface.state
      if (!held) return
      // The listener keeps the first props, so hasEye is the surface's, which never changes for an instance.
      const isOverEye = props.hasEye && event.type !== 'leave' && event.x >= surface.columns - EYE_COLS
      if (event.type === 'down' && isOverEye) surface.post({ action: 'toggle' })
      // The terminal hands a paste to the prompt box, not to this region, so the card asks to hear of focus.
      else if (event.type === 'down' && !held.isFocused) surface.post({ action: 'focus' })
      else if (isOverEye !== held.isOverEye) surface.post({ action: 'hover', isOn: isOverEye })
      if (event.type === 'down' || isOverEye !== held.isOverEye) {
        const isFocused = held.isFocused || event.type === 'down'
        surface.setState({ ...held, isOverEye, isFocused, isCaretOn: isFocused !== held.isFocused || held.isCaretOn })
      }
    })
    surface.onKey(key => {
      const held = surface.state
      if (!held) return
      const next = onKey({ ...held, isFocused: true }, key)
      if (next === 'save') return surface.post({ action: 'save', value: held.text })
      if (next === 'paste') return surface.post({ action: 'paste' })
      if (next === undefined) return
      surface.setState({ ...next, isCaretOn: true })
      // Lets the card drop an error line that the new text answers. This listener keeps the first props,
      // so it can't tell whether an error is showing; the card ignores the message when none is.
      if (next.text !== held.text) surface.post({ action: 'edit' })
    })
  }

  // A press on Save arrives as a later saveAt, a pasted text as a later paste.n.
  if (props.saveAt > state.saveAt || (props.paste && props.paste.n > state.pasteN)) {
    if (props.saveAt > state.saveAt) surface.post({ action: 'save', value: state.text })
    state = { ...state, saveAt: props.saveAt }
    if (props.paste && props.paste.n > state.pasteN) {
      // A copied line often ends in a newline, which is not part of the secret.
      state = { ...insert(state, props.paste.text.replace(/[\r\n]+$/, '')), pasteN: props.paste.n, isFocused: true }
      // The card holds a paste it redirected from the prompt box until the field has it.
      surface.post({ action: 'pasted' })
    }
    surface.setState(state)
  }

  const shown = props.isShown ? state.text : BULLET.repeat(state.text.length)
  const room = Math.max(4, surface.columns - (props.drawsEye ? CHROME_GLYPH : props.hasEye ? CHROME_EYE : CHROME))
  // The slice of the text that fits, kept around the caret.
  const from = Math.max(0, Math.min(state.caret - room + 1, shown.length - room + 1))
  const isCaretShown = state.isFocused && state.isCaretOn && surface.isWindowFocused

  let line
  if (state.text === '') {
    line = (
      <Text wrap="clip">
        {/* The caret's cell stays while it blinks off, so the placeholder holds still. */}
        <Text inverse={isCaretShown}> </Text>
        <Text dimColor>Click here, then type or paste the secret</Text>
      </Text>
    )
  } else if (state.isAll) {
    line = (
      <Text wrap="clip" inverse>
        {shown.slice(from, from + room)}
      </Text>
    )
  } else {
    const at = state.caret
    line = (
      <Text wrap="clip">
        {shown.slice(from, at)}
        {isCaretShown ? <Text inverse>{shown[at] ?? ' '}</Text> : shown[at] ?? ''}
        {shown.slice(at + 1, from + room)}
      </Text>
    )
  }

  return (
    <Box
      width="100%"
      borderStyle="round"
      borderColor={state.isFocused ? 'suggestion' : undefined}
      borderDimColor={!state.isFocused}
      paddingX={1}
    >
      {props.drawsEye ? (
        <Box flexDirection="row" width="100%">
          <Box flexGrow={1}>{line}</Box>
          <Text dimColor={!state.isOverEye}> {props.isShown ? EYE_CLOSED_GLYPH : EYE_GLYPH} </Text>
        </Box>
      ) : (
        line
      )}
    </Box>
  )
}

export default Field
