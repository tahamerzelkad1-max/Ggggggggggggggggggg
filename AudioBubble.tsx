import { useEffect, useRef, useState } from 'react'
import { PauseIcon, PlayIcon } from './icons'

const BARS = [14, 24, 18, 30, 12, 26, 34, 20, 16, 28, 32, 22, 14, 26, 18, 30, 14, 22, 16, 24, 12, 18]

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function AudioBubble({
  src,
  avatarUrl,
  senderName,
  mine,
}: {
  src: string
  avatarUrl?: string
  senderName: string
  mine: boolean
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState<1 | 1.5>(1)

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setCurrent(a.currentTime)
    const onMeta = () => {
      if (Number.isFinite(a.duration)) setDuration(a.duration)
    }
    const onEnded = () => { setPlaying(false); setCurrent(0) }
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('loadedmetadata', onMeta)
    a.addEventListener('ended', onEnded)
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('loadedmetadata', onMeta)
      a.removeEventListener('ended', onEnded)
    }
  }, [])

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed
  }, [speed])

  const toggle = async () => {
    const a = audioRef.current
    if (!a) return
    if (playing) {
      a.pause()
      setPlaying(false)
    } else {
      try {
        a.playbackRate = speed
        await a.play()
        setPlaying(true)
      } catch {
        setPlaying(false)
      }
    }
  }

  const seekTo = (ratio: number) => {
    const a = audioRef.current
    if (!a || !duration) return
    a.currentTime = Math.max(0, Math.min(duration, duration * ratio))
    setCurrent(a.currentTime)
  }

  const progress = duration > 0 ? Math.min(1, current / duration) : 0

  return (
    <div className="flex items-center gap-2.5 min-w-[220px] max-w-[265px] py-1 px-1" dir="ltr">
      <audio ref={audioRef} src={src} preload="metadata" />
      {!mine && (
        <div className="relative shrink-0">
          {avatarUrl ? (
            <img src={avatarUrl} alt="" className="w-9 h-9 rounded-full object-cover" />
          ) : (
            <div className="w-9 h-9 rounded-full bg-[#075E54] text-white grid place-items-center text-sm font-bold">
              {(senderName || '?')[0].toUpperCase()}
            </div>
          )}
        </div>
      )}
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className={`w-8 h-8 rounded-full grid place-items-center shrink-0 transition active:scale-95 ${
          mine ? 'bg-[#075E54] text-white hover:bg-[#128C7E]' : 'bg-[#128C7E]/15 text-[#075E54] dark:text-[#25d366]'
        }`}
      >
        {playing ? <PauseIcon className="w-4 h-4" /> : <PlayIcon className="w-4 h-4 ms-0.5" />}
      </button>
      <div className="flex-1 flex flex-col gap-1">
        <div className="flex items-center gap-[2px] h-7">
          {BARS.map((h, i) => {
            const ratio = i / BARS.length
            const filled = ratio <= progress
            return (
              <button
                key={i}
                type="button"
                aria-label={`Seek ${Math.round(ratio * 100)}%`}
                onClick={() => seekTo(ratio)}
                className={`flex-1 rounded-full transition-colors ${
                  filled
                    ? mine ? 'bg-[#075E54] dark:bg-[#25d366]' : 'bg-[#128C7E] dark:bg-[#25d366]'
                    : mine ? 'bg-[#075E54]/30 dark:bg-white/25' : 'bg-gray-300 dark:bg-gray-600'
                }`}
                style={{ height: `${Math.max(4, Math.round(h * 0.75))}px` }}
              />
            )
          })}
        </div>
        <div className="flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-300 font-semibold tabular-nums">
          <span>{playing || current > 0 ? formatSec(current) : formatSec(duration)}</span>
          <button
            type="button"
            onClick={() => setSpeed(s => (s === 1 ? 1.5 : 1))}
            className="px-2 py-0.5 rounded-full bg-[#075E54]/10 dark:bg-white/10 text-[#075E54] dark:text-[#25d366] font-bold hover:bg-[#075E54]/20 transition"
          >
            {speed}x
          </button>
        </div>
      </div>
    </div>
  )
}
