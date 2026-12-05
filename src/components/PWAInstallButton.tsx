import React, { useState } from 'react';
import { Download, PlusSquare, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  isFa: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ isFa }) => {
  const { canNativeInstall, isIOS, isInstalled, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (canNativeInstall) {
      const outcome = await install();
      if (outcome !== 'unavailable') return;
    }
    setShowGuide(true);
  };

  // Always show on mobile/iOS or when install prompt is ready so users can install for true fullscreen without browser bar
  if (!canNativeInstall && !isIOS && typeof window !== 'undefined' && window.innerWidth >= 820) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-xs font-extrabold text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
        title={isFa ? 'نصب تمام‌صفحه روی گوشی' : 'Install Fullscreen App'}
      >
        <Download className="w-3.5 h-3.5" />
        <span>{isFa ? 'نصب تمام‌صفحه' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-[#070b14]/88"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="max-w-sm w-full bg-[#0b1120] border border-amber-400/35 rounded-2xl p-5 space-y-4 shadow-2xl text-start"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-black text-white">
                {isFa ? 'اجرای تمام‌صفحه بدون نوار مرورگر' : 'Open Fullscreen Without Address Bar'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {isIOS
                ? isFa
                  ? 'در آیفون برای حذف نوار آدرس سافاری، بازی را به صفحه اصلی گوشی اضافه کن:'
                  : 'On iPhone/iPad Safari, add this game to your Home Screen to hide the browser bar:'
                : isFa
                  ? 'برای باز شدن دائمی به صورت تمام‌صفحه (بدون نمایش آدرس سایت بالا)، گزینه زیر را در مرورگر بزن:'
                  : 'Add this game to your phone Home Screen so it launches completely fullscreen with no address bar:'}
            </p>

            <ol className="space-y-2.5 text-xs text-slate-200 bg-[#121a2f] border border-white/10 rounded-xl p-3.5">
              <li className="flex items-center gap-2.5">
                <Share className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>
                  {isIOS
                    ? isFa
                      ? '۱. دکمه Share (اشتراک‌گذاری) پایین یا بالای سافاری را بزن.'
                      : '1. Tap the Share button in Safari.'
                    : isFa
                      ? '۱. منوی سه‌نقطه مرورگر (کروم) را باز کن.'
                      : '1. Open the browser menu (three dots).'}
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <PlusSquare className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  {isIOS
                    ? isFa
                      ? '۲. گزینه Add to Home Screen (افزودن به صفحه اصلی) را انتخاب کن و بازی را از آیکونش باز کن.'
                      : '2. Choose "Add to Home Screen" and launch from your Home icon.'
                    : isFa
                      ? '۲. گزینه Install app یا Add to Home screen را بزن و از آیکون صفحه اصلی وارد شو.'
                      : '2. Tap "Install app" or "Add to Home screen" and launch from the icon.'}
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm cursor-pointer"
            >
              {isFa ? 'متوجه شدم' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
