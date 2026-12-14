import { sanitizeTerminalText } from '../api/response.js'

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const CLEAR_LINE = '\r\u001B[2K'

export interface SpinnerHandle {
  /* Clears the spinner while the task uses the terminal itself, e.g. for a prompt. */
  pause: () => void
  resume: () => void
}

const SILENT_SPINNER: SpinnerHandle = { pause: () => undefined, resume: () => undefined }

/* Runs a task with a stderr spinner so stdout stays clean for data and
   piping. Quiet mode or a non-TTY stderr makes this a pure pass-through. */
export async function withSpinner<T>(
  text: string,
  task: (spinner: SpinnerHandle) => Promise<T>,
  options?: { quiet?: boolean }
): Promise<T> {
  if (options?.quiet || !process.stderr.isTTY) return task(SILENT_SPINNER)

  const safeText = sanitizeTerminalText(text, 200)
  let frame = 0
  const render = () => {
    process.stderr.write(`\r${FRAMES[frame]} ${safeText}`)
    frame = (frame + 1) % FRAMES.length
  }
  let timer: NodeJS.Timeout | undefined
  const start = () => {
    render()
    timer = setInterval(render, 80)
  }
  const stop = () => {
    clearInterval(timer)
    timer = undefined
    process.stderr.write(CLEAR_LINE)
  }
  start()
  try {
    const result = await task({ pause: stop, resume: start })
    stop()
    return result
  } catch (error) {
    stop()
    process.stderr.write(`✖ ${safeText}\n`)
    throw error
  }
}
