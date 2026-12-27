import { useEffect, useState } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [isInstalled, setIsInstalled] = useState(false)
  const [isIOS, setIsIOS] = useState(false)

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    setIsInstalled(isStandalone)

    const ua = window.navigator.userAgent.toLowerCase()
    setIsIOS(/iphone|ipad|ipod/.test(ua))

    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setIsInstalled(true)
      setDeferredPrompt(null)
    }

    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const install = async () => {
    if (!deferredPrompt) return false
    await deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') {
      setIsInstalled(true)
      setDeferredPrompt(null)
      return true
    }
    return false
  }

  return { isInstallable: !!deferredPrompt, isInstalled, isIOS, install }
}

export function PWAInstallButton({ lang }: { lang: 'ar' | 'en' }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall()
  const [showIOSGuide, setShowIOSGuide] = useState(false)

  if (isInstalled) return null

  const label = lang === 'ar' ? 'تثبيت التطبيق' : 'Install App'

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title={label}
        className="px-2.5 py-1 rounded-lg bg-wa text-white text-xs font-semibold shrink-0 hover:opacity-90"
      >
        📲 {label}
      </button>
    )
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title={label}
          className="px-2.5 py-1 rounded-lg border border-wa text-wa text-xs font-semibold shrink-0"
        >
          📲 {label}
        </button>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-4" onClick={() => setShowIOSGuide(false)}>
            <div className="w-full max-w-sm rounded-xl bg-white dark:bg-[#202c33] p-5 space-y-3 shadow-xl" onClick={e => e.stopPropagation()}>
              <h3 className="font-bold text-base">
                {lang === 'ar' ? 'تثبيت WhatsChat على iPhone / iPad' : 'Install WhatsChat on iPhone / iPad'}
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {lang === 'ar'
                  ? '1. اضغط على زر المشاركة (Share) في Safari.\n2. اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'
                  : '1. Tap the Share button in Safari.\n2. Scroll down and tap Add to Home Screen.'}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-lg bg-wa text-white py-2 text-sm font-medium"
              >
                {lang === 'ar' ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </>
    )
  }

  return null
}
