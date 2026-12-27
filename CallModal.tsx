import { useCallback, useEffect, useRef, useState } from 'react'
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { db } from './firebase'
import { isSafeMedia, type CallRecord, type Profile } from './lib'
import { MicIcon, PhoneIcon, VideoIcon } from './icons'

function makeCandId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
    }
  } catch {}
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export type ActiveCallSession =
  | {
      mode: 'outgoing'
      callId: string
      calleeUid: string
      calleeName: string
      calleeAvatar: string
      conversationId: string
      callType: 'voice' | 'video'
    }
  | {
      mode: 'incoming'
      call: CallRecord
    }

type CallPhase =
  | 'preparing'
  | 'ringing_in'
  | 'ringing_out'
  | 'connecting'
  | 'connected'
  | 'declined'
  | 'missed'
  | 'ended'
  | 'error'

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 4,
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function parseSdp(raw?: string): RTCSessionDescriptionInit | null {
  if (!raw) return null
  try {
    const obj = JSON.parse(raw)
    if (obj && typeof obj.sdp === 'string' && (obj.type === 'offer' || obj.type === 'answer')) {
      return { type: obj.type, sdp: obj.sdp }
    }
  } catch {}
  return null
}

function mediaErrorMessage(err: any, lang: 'ar' | 'en', wantsVideo: boolean): string {
  const name = String(err?.name || '')
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return lang === 'ar'
      ? (wantsVideo ? 'يرجى السماح بالوصول إلى الميكروفون والكاميرا من المتصفح.' : 'يرجى السماح بالوصول إلى الميكروفون من المتصفح.')
      : (wantsVideo ? 'Please allow microphone and camera access in your browser.' : 'Please allow microphone access in your browser.')
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return lang === 'ar'
      ? (wantsVideo ? 'لم يتم العثور على ميكروفون أو كاميرا.' : 'لم يتم العثور على ميكروفون.')
      : (wantsVideo ? 'No microphone or camera found on this device.' : 'No microphone found on this device.')
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return lang === 'ar'
      ? 'الميكروفون أو الكاميرا مستعملان من تطبيق آخر.'
      : 'Microphone or camera is busy in another app.'
  }
  return lang === 'ar'
    ? 'تعذّر بدء المكالمة. تأكد من الاتصال والصلاحيات.'
    : 'Could not start the call. Check connection and permissions.'
}

function CallAvatar({ name, url, size = 116 }: { name: string; url: string; size?: number }) {
  const safe = url && isSafeMedia(url)
  const cls = size >= 110 ? 'w-28 h-28 text-4xl' : 'w-20 h-20 text-2xl'
  if (safe) {
    return <img src={url} alt={name} className={`${cls} rounded-full object-cover shadow-2xl border-2 border-white/25`} />
  }
  const letter = (name || '?').trim().charAt(0).toUpperCase() || '?'
  return (
    <div className={`${cls} rounded-full bg-white/15 border-2 border-white/25 text-white font-extrabold grid place-items-center shadow-2xl`}>
      {letter}
    </div>
  )
}

function HangupIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.69-1.36-2.67-1.85a1 1 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9Z" />
    </svg>
  )
}

function MicOffIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="m2 2 20 20" />
      <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
      <path d="M5 10v2a7 7 0 0 0 12 5" />
      <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
      <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
      <path d="M12 19v3M8 22h8" />
    </svg>
  )
}

function VideoOffIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M10.66 6H14a2 2 0 0 1 2 2v2.5l5.248-3.062A.5.5 0 0 1 22 7.87v8.196" />
      <path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" />
      <path d="m2 2 20 20" />
    </svg>
  )
}

function FlipCameraIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5l2-2h4l2 2h3a2 2 0 0 1 2 2v3" />
      <path d="M16 15a4 4 0 1 0 4 4" />
      <path d="M16 11v4h4" />
    </svg>
  )
}

export default function CallModal({
  lang,
  me,
  session,
  onClose,
}: {
  lang: 'ar' | 'en'
  me: Profile
  session: ActiveCallSession
  onClose: () => void
}) {
  const isOutgoing = session.mode === 'outgoing'
  const callId = isOutgoing ? session.callId : session.call.id
  const myRole: 'caller' | 'callee' = isOutgoing ? 'caller' : 'callee'
  const peerName = isOutgoing ? session.calleeName : session.call.callerName
  const peerAvatar = isOutgoing ? session.calleeAvatar : session.call.callerAvatar
  const initialCallType: 'voice' | 'video' = isOutgoing
    ? session.callType
    : session.call.callType === 'video' ? 'video' : 'voice'

  const [phase, setPhase] = useState<CallPhase>(isOutgoing ? 'preparing' : 'ringing_in')
  const [errorMsg, setErrorMsg] = useState('')
  const [notice, setNotice] = useState('')
  const [muted, setMuted] = useState(false)
  const [camOff, setCamOff] = useState(false)
  const [hasLocalVideo, setHasLocalVideo] = useState(false)
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [duration, setDuration] = useState(0)

  const pcRef = useRef<RTCPeerConnection | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const remoteStreamRef = useRef<MediaStream | null>(null)
  const localVideoRef = useRef<HTMLVideoElement | null>(null)
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null)
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null)

  const unsubDocRef = useRef<(() => void) | null>(null)
  const unsubCandRef = useRef<(() => void) | null>(null)
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const noAnswerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const callDocCreatedRef = useRef(!isOutgoing)
  const closingRef = useRef(false)
  const pendingLocalCandsRef = useRef<RTCIceCandidateInit[]>([])
  const pendingRemoteCandsRef = useRef<RTCIceCandidateInit[]>([])
  const seenRemoteCandIdsRef = useRef<Set<string>>(new Set())

  const stopRingTone = useCallback(() => {
    if (ringTimerRef.current) {
      clearInterval(ringTimerRef.current)
      ringTimerRef.current = null
    }
    try {
      audioCtxRef.current?.close()
    } catch {}
    audioCtxRef.current = null
  }, [])

  const startRingTone = useCallback((kind: 'incoming' | 'outgoing') => {
    stopRingTone()
    const playPulse = () => {
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext
        if (!AC) return
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AC()
        }
        const ctx = audioCtxRef.current
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {})
        }
        const now = ctx.currentTime
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(kind === 'incoming' ? 587 : 440, now)
        if (kind === 'incoming') {
          osc.frequency.setValueAtTime(784, now + 0.16)
        }
        gain.gain.setValueAtTime(0.0001, now)
        gain.gain.exponentialRampToValueAtTime(0.08, now + 0.04)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'incoming' ? 0.52 : 0.65))
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.72)
      } catch {}
    }
    playPulse()
    ringTimerRef.current = setInterval(playPulse, kind === 'incoming' ? 2200 : 3000)
  }, [stopRingTone])

  const cleanupMediaAndRtc = useCallback(() => {
    stopRingTone()
    if (noAnswerTimerRef.current) {
      clearTimeout(noAnswerTimerRef.current)
      noAnswerTimerRef.current = null
    }
    unsubDocRef.current?.()
    unsubDocRef.current = null
    unsubCandRef.current?.()
    unsubCandRef.current = null

    if (pcRef.current) {
      try {
        pcRef.current.ontrack = null
        pcRef.current.onicecandidate = null
        pcRef.current.onconnectionstatechange = null
        pcRef.current.close()
      } catch {}
      pcRef.current = null
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(tr => {
        try { tr.stop() } catch {}
      })
      localStreamRef.current = null
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach(tr => {
        try { tr.stop() } catch {}
      })
      remoteStreamRef.current = null
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null
  }, [stopRingTone])

  const scheduleClose = useCallback((ms = 1200) => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      cleanupMediaAndRtc()
      onClose()
    }, ms)
  }, [cleanupMediaAndRtc, onClose])

  const writeCandidate = useCallback(async (cand: RTCIceCandidateInit) => {
    const cid = makeCandId()
    const payload = JSON.stringify(cand)
    if (payload.length > 1950) return
    try {
      await setDoc(doc(db, 'calls', callId, 'candidates', cid), {
        id: cid,
        senderUid: me.id,
        role: myRole,
        candidate: payload,
        createdAt: serverTimestamp(),
      })
    } catch {}
  }, [callId, me.id, myRole])

  const flushLocalCandidates = useCallback(() => {
    const list = pendingLocalCandsRef.current.splice(0)
    list.forEach(c => { writeCandidate(c) })
  }, [writeCandidate])

  const flushRemoteCandidates = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return
    const list = pendingRemoteCandsRef.current.splice(0)
    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c))
      } catch {}
    }
  }, [])

  const bindRemoteStream = useCallback((stream: MediaStream) => {
    remoteStreamRef.current = stream
    if (remoteAudioRef.current && remoteAudioRef.current.srcObject !== stream) {
      remoteAudioRef.current.srcObject = stream
      remoteAudioRef.current.play().catch(() => {})
    }
    if (remoteVideoRef.current && remoteVideoRef.current.srcObject !== stream) {
      remoteVideoRef.current.srcObject = stream
      remoteVideoRef.current.play().catch(() => {})
    }
    const checkVideo = () => {
      const hasV = stream.getVideoTracks().some(t => t.readyState === 'live')
      setHasRemoteVideo(hasV)
    }
    checkVideo()
    stream.onaddtrack = checkVideo
    stream.onremovetrack = checkVideo
    stream.getVideoTracks().forEach(t => {
      t.onunmute = checkVideo
      t.onmute = checkVideo
      t.onended = checkVideo
    })
  }, [])

  const acquireLocalMedia = useCallback(async (withVideo: boolean): Promise<{ stream: MediaStream; videoEnabled: boolean }> => {
    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    }
    if (!withVideo) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false })
      return { stream, videoEnabled: false }
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      })
      return { stream, videoEnabled: stream.getVideoTracks().length > 0 }
    } catch {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false })
      setNotice(
        lang === 'ar'
          ? 'تم المتابعة بالصوت فقط لعدم توفر الكاميرا.'
          : 'Continuing with voice only because camera is unavailable.'
      )
      return { stream, videoEnabled: false }
    }
  }, [lang])

  const createPeerConnection = useCallback((localStream: MediaStream): RTCPeerConnection => {
    const pc = new RTCPeerConnection(RTC_CONFIG)
    pcRef.current = pc

    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream)
    })

    const incomingRemote = new MediaStream()
    pc.ontrack = ev => {
      if (ev.streams && ev.streams[0]) {
        bindRemoteStream(ev.streams[0])
      } else {
        incomingRemote.addTrack(ev.track)
        bindRemoteStream(incomingRemote)
      }
    }

    pc.onicecandidate = ev => {
      if (!ev.candidate) return
      const json = ev.candidate.toJSON()
      if (!callDocCreatedRef.current) {
        pendingLocalCandsRef.current.push(json)
      } else {
        writeCandidate(json)
      }
    }

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState
      if (st === 'connected') {
        stopRingTone()
        if (noAnswerTimerRef.current) {
          clearTimeout(noAnswerTimerRef.current)
          noAnswerTimerRef.current = null
        }
        setPhase('connected')
      } else if (st === 'failed') {
        setNotice(
          lang === 'ar'
            ? 'انقطع الاتصال بالشبكة، يرجى إعادة المحاولة.'
            : 'Connection lost. Please try calling again.'
        )
      }
    }

    return pc
  }, [bindRemoteStream, lang, stopRingTone, writeCandidate])

  const subscribeCandidates = useCallback((pc: RTCPeerConnection) => {
    unsubCandRef.current?.()
    unsubCandRef.current = onSnapshot(
      query(collection(db, 'calls', callId, 'candidates'), limit(100)),
      snap => {
        snap.docChanges().forEach(ch => {
          if (ch.type !== 'added') return
          const d = ch.doc.data()
          if (d.role === myRole) return
          if (seenRemoteCandIdsRef.current.has(ch.doc.id)) return
          seenRemoteCandIdsRef.current.add(ch.doc.id)
          try {
            const cand = JSON.parse(String(d.candidate || '')) as RTCIceCandidateInit
            if (pc.remoteDescription) {
              pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {})
            } else {
              pendingRemoteCandsRef.current.push(cand)
            }
          } catch {}
        })
      },
      () => {}
    )
  }, [callId, myRole])

  // Bind local preview video whenever local video becomes available
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current && hasLocalVideo) {
      localVideoRef.current.srcObject = localStreamRef.current
      localVideoRef.current.play().catch(() => {})
    }
  }, [hasLocalVideo, phase])

  // Keep remote video/audio refs bound on re-render when connected
  useEffect(() => {
    if (remoteVideoRef.current && remoteStreamRef.current && hasRemoteVideo) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current
      remoteVideoRef.current.play().catch(() => {})
    }
    if (remoteAudioRef.current && remoteStreamRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current
      remoteAudioRef.current.play().catch(() => {})
    }
  }, [hasRemoteVideo, phase])

  // Call duration timer once connected
  useEffect(() => {
    if (phase !== 'connected') return
    const timer = setInterval(() => setDuration(s => s + 1), 1000)
    return () => clearInterval(timer)
  }, [phase])

  // Start outgoing call or ring incoming call on mount
  useEffect(() => {
    let cancelled = false

    if (session.mode === 'incoming') {
      startRingTone('incoming')
      // Watch for caller hanging up before callee answers
      unsubDocRef.current = onSnapshot(doc(db, 'calls', session.call.id), snap => {
        if (!snap.exists() || closingRef.current) return
        const data = snap.data()
        const st = String(data.status || '')
        if (st === 'ended' || st === 'missed' || st === 'declined') {
          closingRef.current = true
          stopRingTone()
          setPhase(st === 'missed' ? 'missed' : 'ended')
          scheduleClose(900)
        }
      }, () => {})
      return () => {
        cancelled = true
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
        cleanupMediaAndRtc()
      }
    }

    // Outgoing WebRTC setup
    ;(async () => {
      try {
        if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error(lang === 'ar' ? 'هذا المتصفح لا يدعم المكالمات المباشرة.' : 'WebRTC calls are not supported on this browser.')
        }
        const { stream, videoEnabled } = await acquireLocalMedia(session.callType === 'video')
        if (cancelled || closingRef.current) {
          stream.getTracks().forEach(t => t.stop())
          return
        }
        localStreamRef.current = stream
        setHasLocalVideo(videoEnabled)
        if (localVideoRef.current && videoEnabled) {
          localVideoRef.current.srcObject = stream
        }

        const pc = createPeerConnection(stream)
        const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
        await pc.setLocalDescription(offer)

        const offerJson = JSON.stringify({ type: offer.type, sdp: offer.sdp })
        if (offerJson.length > 15800) {
          throw new Error(lang === 'ar' ? 'تعذّر تجهيز بيانات المكالمة.' : 'Offer payload too large.')
        }

        await setDoc(doc(db, 'calls', session.callId), {
          id: session.callId,
          callerUid: me.id,
          callerName: me.username.slice(0, 40),
          callerAvatar: me.avatar_url && isSafeMedia(me.avatar_url) ? me.avatar_url.slice(0, 1000) : '',
          calleeUid: session.calleeUid.slice(0, 128),
          calleeName: session.calleeName.slice(0, 60),
          calleeAvatar: session.calleeAvatar && isSafeMedia(session.calleeAvatar) ? session.calleeAvatar.slice(0, 1000) : '',
          conversationId: session.conversationId.slice(0, 128),
          callType: session.callType,
          status: 'ringing',
          offer: offerJson,
          answer: '',
          createdAt: serverTimestamp(),
        })

        callDocCreatedRef.current = true
        flushLocalCandidates()
        subscribeCandidates(pc)

        setPhase('ringing_out')
        startRingTone('outgoing')

        noAnswerTimerRef.current = setTimeout(async () => {
          if (closingRef.current) return
          if (pcRef.current?.connectionState === 'connected') return
          closingRef.current = true
          stopRingTone()
          setPhase('missed')
          try {
            await updateDoc(doc(db, 'calls', session.callId), { status: 'missed', endedAt: serverTimestamp() })
          } catch {}
          scheduleClose(1400)
        }, 55000)

        unsubDocRef.current = onSnapshot(doc(db, 'calls', session.callId), async snap => {
          if (!snap.exists() || closingRef.current) return
          const d = snap.data()
          const st = String(d.status || '')
          if (st === 'declined') {
            closingRef.current = true
            stopRingTone()
            setPhase('declined')
            scheduleClose(1300)
            return
          }
          if (st === 'ended' || st === 'missed') {
            closingRef.current = true
            stopRingTone()
            setPhase(st === 'missed' ? 'missed' : 'ended')
            scheduleClose(1000)
            return
          }
          if (st === 'accepted' && d.answer && pcRef.current && !pcRef.current.remoteDescription) {
            const ans = parseSdp(String(d.answer))
            if (ans) {
              stopRingTone()
              if (noAnswerTimerRef.current) {
                clearTimeout(noAnswerTimerRef.current)
                noAnswerTimerRef.current = null
              }
              setPhase('connecting')
              try {
                await pcRef.current.setRemoteDescription(new RTCSessionDescription(ans))
                await flushRemoteCandidates(pcRef.current)
              } catch {}
            }
          }
        }, () => {})
      } catch (err: any) {
        if (cancelled) return
        stopRingTone()
        setErrorMsg(
          err?.message && !String(err?.name || '').includes('Error')
            ? err.message
            : mediaErrorMessage(err, lang, session.callType === 'video')
        )
        setPhase('error')
      }
    })()

    return () => {
      cancelled = true
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      cleanupMediaAndRtc()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId])

  const answerIncoming = async (withVideo: boolean) => {
    if (session.mode !== 'incoming' || closingRef.current) return
    stopRingTone()
    setPhase('connecting')
    try {
      if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error(lang === 'ar' ? 'هذا المتصفح لا يدعم المكالمات المباشرة.' : 'WebRTC calls are not supported on this browser.')
      }
      const offer = parseSdp(session.call.offer)
      if (!offer) {
        throw new Error(lang === 'ar' ? 'انتهت صلاحية إشارة المكالمة.' : 'Call signal expired.')
      }

      const { stream, videoEnabled } = await acquireLocalMedia(withVideo)
      localStreamRef.current = stream
      setHasLocalVideo(videoEnabled)
      if (localVideoRef.current && videoEnabled) {
        localVideoRef.current.srcObject = stream
      }

      const pc = createPeerConnection(stream)
      await pc.setRemoteDescription(new RTCSessionDescription(offer))
      await flushRemoteCandidates(pc)

      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      const answerJson = JSON.stringify({ type: answer.type, sdp: answer.sdp })
      if (answerJson.length > 15800) {
        throw new Error(lang === 'ar' ? 'تعذّر الرد على المكالمة.' : 'Answer payload too large.')
      }

      await updateDoc(doc(db, 'calls', session.call.id), {
        status: 'accepted',
        answer: answerJson,
      })

      subscribeCandidates(pc)
    } catch (err: any) {
      setErrorMsg(
        err?.message && !String(err?.name || '').includes('Error')
          ? err.message
          : mediaErrorMessage(err, lang, withVideo)
      )
      setPhase('error')
    }
  }

  const declineCall = async () => {
    if (closingRef.current) return
    closingRef.current = true
    stopRingTone()
    setPhase('declined')
    try {
      await updateDoc(doc(db, 'calls', callId), { status: 'declined', endedAt: serverTimestamp() })
    } catch {}
    scheduleClose(600)
  }

  const hangUp = async () => {
    if (closingRef.current) return
    closingRef.current = true
    stopRingTone()
    if (callDocCreatedRef.current) {
      try {
        await updateDoc(doc(db, 'calls', callId), { status: 'ended', endedAt: serverTimestamp() })
      } catch {}
    }
    cleanupMediaAndRtc()
    onClose()
  }

  const toggleMute = () => {
    const stream = localStreamRef.current
    if (!stream) return
    const next = !muted
    stream.getAudioTracks().forEach(t => { t.enabled = !next })
    setMuted(next)
  }

  const toggleCamera = () => {
    const stream = localStreamRef.current
    if (!stream) return
    const tracks = stream.getVideoTracks()
    if (!tracks.length) return
    const next = !camOff
    tracks.forEach(t => { t.enabled = !next })
    setCamOff(next)
  }

  const flipCamera = async () => {
    const pc = pcRef.current
    const stream = localStreamRef.current
    if (!pc || !stream || !hasLocalVideo) return
    const nextFacing: 'user' | 'environment' = facing === 'user' ? 'environment' : 'user'
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      const newTrack = camStream.getVideoTracks()[0]
      if (!newTrack) return
      const sender = pc.getSenders().find(s => s.track?.kind === 'video')
      if (sender) {
        await sender.replaceTrack(newTrack)
      }
      stream.getVideoTracks().forEach(old => {
        old.stop()
        stream.removeTrack(old)
      })
      stream.addTrack(newTrack)
      newTrack.enabled = !camOff
      setFacing(nextFacing)
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream
      }
    } catch {}
  }

  const statusText = (() => {
    if (phase === 'preparing') return lang === 'ar' ? 'جاري تجهيز الميكروفون...' : 'Preparing audio...'
    if (phase === 'ringing_in') {
      return initialCallType === 'video'
        ? (lang === 'ar' ? 'مكالمة فيديو واردة...' : 'Incoming video call...')
        : (lang === 'ar' ? 'مكالمة صوتية واردة...' : 'Incoming voice call...')
    }
    if (phase === 'ringing_out') return lang === 'ar' ? 'جاري الرنين...' : 'Ringing...'
    if (phase === 'connecting') return lang === 'ar' ? 'جاري الاتصال...' : 'Connecting...'
    if (phase === 'connected') return formatDuration(duration)
    if (phase === 'declined') return lang === 'ar' ? 'تم رفض المكالمة' : 'Call declined'
    if (phase === 'missed') return lang === 'ar' ? 'لم يرد الطرف الآخر' : 'No answer'
    if (phase === 'ended') return lang === 'ar' ? 'انتهت المكالمة' : 'Call ended'
    return lang === 'ar' ? 'تعذّر الاتصال' : 'Call failed'
  })()

  const showRemoteVideoFull = hasRemoteVideo && (phase === 'connected' || phase === 'connecting')

  return (
    <div className="fixed inset-0 z-[90] bg-gradient-to-b from-[#075E54] via-[#0b3f3a] to-[#0b141a] text-white flex flex-col justify-between overflow-hidden select-none">
      {/* Always-mounted remote audio for reliable mobile playback */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Remote video background when available */}
      {showRemoteVideoFull && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 w-full h-full object-cover bg-black"
        />
      )}
      {showRemoteVideoFull && (
        <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/70 pointer-events-none" />
      )}

      {/* Local PiP video */}
      {hasLocalVideo && !camOff && phase !== 'ringing_in' && phase !== 'error' && (
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className={`absolute top-5 end-4 z-20 w-24 h-36 sm:w-32 sm:h-44 object-cover rounded-2xl border-2 border-white/40 shadow-2xl bg-black ${facing === 'user' ? 'scale-x-[-1]' : ''}`}
        />
      )}

      {/* Top info bar */}
      <div className="relative z-10 pt-10 px-6 text-center space-y-2">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 backdrop-blur-sm text-xs font-semibold tracking-wide">
          {initialCallType === 'video' ? <VideoIcon className="w-3.5 h-3.5" /> : <PhoneIcon className="w-3.5 h-3.5" />}
          <span>
            {initialCallType === 'video'
              ? (lang === 'ar' ? 'صوت + فيديو' : 'Voice + Video')
              : (lang === 'ar' ? 'صوت فقط' : 'Voice Only')}
          </span>
        </div>
        <h2 className="text-3xl font-extrabold drop-shadow-sm truncate">{peerName}</h2>
        <p className={`text-sm font-medium drop-shadow-sm ${phase === 'connected' ? 'text-[#25d366]' : 'text-white/85'}`}>
          {statusText}
        </p>
        {notice && (
          <p className="mx-auto max-w-xs text-xs bg-black/40 border border-white/15 px-3 py-1.5 rounded-xl text-white/90">
            {notice}
          </p>
        )}
      </div>

      {/* Center avatar (when remote video is not active) */}
      {!showRemoteVideoFull && (
        <div className="relative z-10 flex flex-col items-center justify-center gap-5 px-6">
          <div className={`relative p-2 rounded-full ${phase === 'ringing_in' || phase === 'ringing_out' ? 'bg-white/10 ring-8 ring-white/10 animate-pulse' : 'bg-white/10'}`}>
            <CallAvatar name={peerName} url={peerAvatar} size={116} />
          </div>
          {phase === 'error' && errorMsg && (
            <div className="max-w-xs text-center text-sm bg-red-950/70 border border-red-400/40 rounded-2xl px-4 py-3 text-red-100">
              {errorMsg}
            </div>
          )}
        </div>
      )}
      {showRemoteVideoFull && <div className="flex-1" />}

      {/* Bottom controls */}
      <div className="relative z-20 pb-10 pt-4 px-5 flex flex-col items-center gap-4">
        {phase === 'ringing_in' ? (
          <div className="flex items-center justify-center gap-6 flex-wrap">
            {/* Decline */}
            <button
              type="button"
              onClick={declineCall}
              className="flex flex-col items-center gap-1.5 group"
            >
              <span className="w-16 h-16 rounded-full bg-red-600 group-hover:bg-red-700 grid place-items-center shadow-xl transition">
                <HangupIcon className="w-7 h-7" />
              </span>
              <span className="text-xs font-semibold text-white/90">{lang === 'ar' ? 'رفض' : 'Decline'}</span>
            </button>

            {/* Voice-only Answer (also offered on video calls so user can choose voice only!) */}
            <button
              type="button"
              onClick={() => answerIncoming(false)}
              className="flex flex-col items-center gap-1.5 group"
            >
              <span className="w-16 h-16 rounded-full bg-[#25d366] group-hover:bg-[#1ebe5a] text-[#05342e] grid place-items-center shadow-xl transition">
                <PhoneIcon className="w-7 h-7" />
              </span>
              <span className="text-xs font-semibold text-white/90">
                {initialCallType === 'video'
                  ? (lang === 'ar' ? 'رد بالصوت فقط' : 'Voice only')
                  : (lang === 'ar' ? 'رد' : 'Answer')}
              </span>
            </button>

            {/* Video + Voice Answer */}
            {initialCallType === 'video' && (
              <button
                type="button"
                onClick={() => answerIncoming(true)}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-16 h-16 rounded-full bg-[#128C7E] group-hover:bg-[#0f786c] border-2 border-white/40 grid place-items-center shadow-xl transition">
                  <VideoIcon className="w-7 h-7" />
                </span>
                <span className="text-xs font-semibold text-white/90">{lang === 'ar' ? 'رد بالصوت والكاميرا' : 'Video answer'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center gap-4 bg-black/35 backdrop-blur-md px-5 py-3.5 rounded-full border border-white/15">
            {/* Mute / Unmute */}
            {phase !== 'error' && (
              <button
                type="button"
                onClick={toggleMute}
                title={muted ? (lang === 'ar' ? 'تشغيل الميكروفون' : 'Unmute') : (lang === 'ar' ? 'كتم الميكروفون' : 'Mute')}
                className={`w-13 h-13 p-3.5 rounded-full grid place-items-center transition ${muted ? 'bg-white text-[#0b141a]' : 'bg-white/15 hover:bg-white/25 text-white'}`}
              >
                {muted ? <MicOffIcon className="w-6 h-6" /> : <MicIcon className="w-6 h-6" />}
              </button>
            )}

            {/* Toggle Camera (only when call has a video track) */}
            {phase !== 'error' && hasLocalVideo && (
              <button
                type="button"
                onClick={toggleCamera}
                title={camOff ? (lang === 'ar' ? 'تشغيل الكاميرا' : 'Camera On') : (lang === 'ar' ? 'إيقاف الكاميرا' : 'Camera Off')}
                className={`w-13 h-13 p-3.5 rounded-full grid place-items-center transition ${camOff ? 'bg-white text-[#0b141a]' : 'bg-white/15 hover:bg-white/25 text-white'}`}
              >
                {camOff ? <VideoOffIcon className="w-6 h-6" /> : <VideoIcon className="w-6 h-6" />}
              </button>
            )}

            {/* Flip Camera */}
            {phase !== 'error' && hasLocalVideo && !camOff && (
              <button
                type="button"
                onClick={flipCamera}
                title={lang === 'ar' ? 'قلب الكاميرا' : 'Flip Camera'}
                className="w-13 h-13 p-3.5 rounded-full bg-white/15 hover:bg-white/25 text-white grid place-items-center transition"
              >
                <FlipCameraIcon className="w-6 h-6" />
              </button>
            )}

            {/* Hang up / Close */}
            <button
              type="button"
              onClick={phase === 'error' ? () => { cleanupMediaAndRtc(); onClose() } : hangUp}
              title={lang === 'ar' ? 'إنهاء المكالمة' : 'End Call'}
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white grid place-items-center shadow-xl transition"
            >
              <HangupIcon className="w-7 h-7" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
