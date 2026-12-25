import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { AboutHeading } from '../components/About'
import { costLabel } from './chatLog'
import type { ChatItem } from './chatLog'
import type { Planner } from './plannerContext'
import styles from './PlannerPanel.module.css'

/** What a running tool's chip says until its result names what it did. */
const RUNNING: Record<string, string> = {
  get_context: 'reading the training context',
  read_reference: 'reading a reference',
  vdot: 'working out a VDOT',
  pull_runs: 'pulling new runs from Garmin',
  log_body: 'logging how your body is',
  log_effort: 'logging how hard a run felt',
  log_remove: 'removing a log entry',
  mark_race: 'marking a run as a race',
  write_draft: 'writing the draft',
  patch_draft: 'changing the draft',
  read_draft: 'reading the draft',
  check_draft: 'checking the draft',
  propose_draft: 'proposing the draft',
  show_version: 'reading a plan version',
}

/**
 * The planning chat: Claude asks, the athlete answers, and each step Claude
 * takes shows as a one-line chip that opens to its output.
 *
 * Beside the plan on a desktop, where the page makes room for it, and a
 * bottom sheet on a phone. The conversation lives in `PlannerProvider`, so
 * closing the panel or moving to another view loses nothing. The room is
 * `:root[data-planner-open]`, set while this is mounted and no longer, so a
 * view the panel is not drawn on keeps its full width.
 */
export function PlannerPanel({ planner }: { planner: Planner }) {
  const titleId = useId()
  const { offer, log } = planner
  const status = offer?.status ?? null
  const ready = offer?.mounted === true && status?.available === true
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.plannerOpen = ''
    return () => {
      delete root.dataset.plannerOpen
    }
  }, [])

  const about = (
    <>
      <p>
        Claude {status?.model ?? 'claude-opus-5-5'} answers here through the Claude API, with the key this server
        reads from <code>ANTHROPIC_API_KEY</code> or <code>~/anthropic/key.txt</code>. The key is billed to the
        Claude Console account it belongs to, separately from any Claude subscription, and never leaves this
        server.
      </p>
      <p>
        What you write, and the runs, plans and athlete log Claude reads to answer, are sent to Anthropic. Claude
        logs what you tell it about your body and proposes new plan versions itself; accepting or rejecting one is
        only ever the button on the proposal.
      </p>
      <p>
        The cost is counted from the tokens each request to Claude reports, at the model's list prices, so it is an
        estimate of what the Console bills. A conversation stops after {status?.round_cap ?? log.roundCap ?? 80}{' '}
        requests; start a new one to go on.
      </p>
    </>
  )

  return (
    <aside
      className={styles.panel}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') planner.setOpen(false)
      }}
    >
      <div className={styles.head}>
        <AboutHeading id={titleId} className={styles.title} name="About this chat" text={about}>
          Plan with Claude
        </AboutHeading>
        <button
          ref={closeRef}
          type="button"
          className={styles.close}
          aria-label="Close the chat"
          onClick={() => planner.setOpen(false)}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" className={styles.closeIcon}>
            <path d="M5 5l10 10M15 5L5 15" />
          </svg>
        </button>
      </div>
      <Body planner={planner} ready={ready} />
      <Composer planner={planner} ready={ready} />
      <div className={styles.foot}>
        <span>{costLabel(log.costUsd)}</span>
        {(log.items.length > 0 || planner.sendError !== null) && (
          <button type="button" className={styles.quiet} onClick={planner.startOver} disabled={log.busy && planner.sendError === null}>
            New conversation
          </button>
        )}
      </div>
    </aside>
  )
}

/** The conversation, or what stands in the way of having one. */
function Body({ planner, ready }: { planner: Planner; ready: boolean }) {
  const { offer, log } = planner
  const end = useRef<HTMLDivElement>(null)
  const lastItem = log.items.at(-1)
  const scrollKey = `${String(log.items.length)}:${lastItem?.kind === 'assistant' ? String(lastItem.text.length) : ''}`

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [scrollKey, log.waiting])

  if (offer === undefined) return <p className={styles.note}>Asking the server whether it runs the chat…</p>
  if (offer === null) {
    return (
      <p className={styles.note} role="alert">
        Could not ask the server about the chat: {planner.offerError}
      </p>
    )
  }
  if (!offer.mounted) {
    return (
      <div className={styles.note}>
        <p>This server does not run the planning chat. Start it with</p>
        <code className={styles.command}>uv run activity-analysis serve --planner</code>
      </div>
    )
  }
  if (!ready) {
    return (
      <div className={styles.note}>
        <p>The chat needs a Claude API key. {offer.status?.reason}</p>
        <p>
          A key comes from the Claude Console and is billed there, separately from a Claude subscription. Once it is
          in place, close this panel and open it again.
        </p>
      </div>
    )
  }

  return (
    <div className={styles.log} aria-live="polite">
      {log.items.length === 0 && (
        <p className={styles.note}>
          Ask for a plan toward a race, or a revision of the one you have. Claude reads your training first, then asks
          about anything it needs to know.
        </p>
      )}
      {log.items.map((item) => (
        <Item key={item.seq} item={item} />
      ))}
      {log.waiting && (
        <p className={styles.waiting} aria-label="Claude is working">
          <span />
          <span />
          <span />
        </p>
      )}
      {planner.sendError !== null && (
        <p className={styles.error} role="alert">
          {planner.sendError}
        </p>
      )}
      <div ref={end} />
    </div>
  )
}

function Item({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className={styles.user}>
          <span className={styles.who}>You</span>
          <p className={styles.text}>{item.text}</p>
        </div>
      )
    case 'assistant':
      return (
        <div className={styles.claude}>
          <span className={styles.who}>Claude</span>
          <p className={styles.text}>{item.text}</p>
        </div>
      )
    case 'tool':
      return <ToolChip item={item} />
    case 'proposal':
      return (
        <p className={styles.proposal}>
          Proposal v{item.number} is ready.{' '}
          <Link
            to="/plan/$goalId"
            params={{ goalId: item.goalId }}
            search={{ version: item.number }}
            className={styles.link}
          >
            Open it
          </Link>
        </p>
      )
    case 'error':
      return (
        <p className={styles.error} role="alert">
          {item.message}
        </p>
      )
  }
}

/** One tool step: its line, which opens to what the tool answered. */
function ToolChip({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  if (item.summary === null) {
    return <p className={`${styles.chip} ${styles.running}`}>{RUNNING[item.name] ?? item.name}…</p>
  }
  return (
    <details className={`${styles.chip} ${item.isError ? styles.chipError : ''}`}>
      <summary className={styles.chipSummary}>{item.summary}</summary>
      <pre className={styles.output}>{item.output}</pre>
    </details>
  )
}

/** The reply box: Enter sends, Shift+Enter starts a new line. */
function Composer({ planner, ready }: { planner: Planner; ready: boolean }) {
  const [text, setText] = useState('')
  const { log } = planner
  const disabled = !ready || log.busy || log.closed
  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    const message = text.trim()
    if (message === '' || disabled) return
    planner.send(message)
    setText('')
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event)
  }
  return (
    <form className={styles.composer} onSubmit={submit}>
      <textarea
        className={styles.input}
        aria-label="Your message"
        placeholder={log.closed ? 'This conversation is over: start a new one' : 'Reply…'}
        rows={2}
        maxLength={20000}
        value={text}
        disabled={!ready || log.closed}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className={styles.send} disabled={disabled || text.trim() === ''}>
        Send
      </button>
    </form>
  )
}
