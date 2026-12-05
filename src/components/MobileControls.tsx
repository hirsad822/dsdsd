import React, { useRef, useState } from 'react';
import { ArrowUp, HandGrab, MapPin, Zap } from 'lucide-react';
import type { ViewportActions } from '../game/ParkourViewport';

interface MobileControlsProps {
  actionsRef: React.MutableRefObject<ViewportActions | null>;
  isFa: boolean;
}

export const MobileControls: React.FC<MobileControlsProps> = ({ actionsRef, isFa }) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const joyTouchIdRef = useRef<number | null>(null);
  const [knobPos, setKnobPos] = useState({ x: 0, y: 0 });
  const [sprintLocked, setSprintLocked] = useState(false);
  const [jumpActive, setJumpActive] = useState(false);

  const MAX_RADIUS = 44;

  const updateJoystickFromTouch = (clientX: number, clientY: number, lockSprint: boolean) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_RADIUS) {
      dx = (dx / dist) * MAX_RADIUS;
      dy = (dy / dist) * MAX_RADIUS;
    }
    setKnobPos({ x: dx, y: dy });

    const normX = dx / MAX_RADIUS;
    const normZ = dy / MAX_RADIUS;
    const autoSprint = dist > MAX_RADIUS * 0.84;
    actionsRef.current?.setVirtualMove(normX, normZ, lockSprint || autoSprint);
  };

  const resetJoystick = () => {
    joyTouchIdRef.current = null;
    setKnobPos({ x: 0, y: 0 });
    actionsRef.current?.setVirtualMove(0, 0, sprintLocked);
  };

  const onJoyTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (joyTouchIdRef.current !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    joyTouchIdRef.current = t.identifier;
    updateJoystickFromTouch(t.clientX, t.clientY, sprintLocked);
  };

  const onJoyTouchMove = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (joyTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === joyTouchIdRef.current) {
        updateJoystickFromTouch(t.clientX, t.clientY, sprintLocked);
        break;
      }
    }
  };

  const onJoyTouchEnd = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (joyTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === joyTouchIdRef.current) {
        resetJoystick();
        break;
      }
    }
  };

  const toggleSprintLock = (e: React.TouchEvent) => {
    e.stopPropagation();
    const next = !sprintLocked;
    setSprintLocked(next);
    actionsRef.current?.setVirtualMove(knobPos.x / MAX_RADIUS, knobPos.y / MAX_RADIUS, next);
  };

  return (
    <div
      dir="ltr"
      className="fixed inset-x-0 bottom-0 z-20 pointer-events-none flex items-end justify-between px-5 pb-6 sm:px-8 sm:pb-8 select-none"
    >
      {/* Left Thumb: Virtual Analog Joystick */}
      <div
        ref={padRef}
        onTouchStart={onJoyTouchStart}
        onTouchMove={onJoyTouchMove}
        onTouchEnd={onJoyTouchEnd}
        onTouchCancel={onJoyTouchEnd}
        style={{ touchAction: 'none' }}
        className="pointer-events-auto relative w-32 h-32 rounded-full bg-[#0b1120]/75 border-2 border-white/20 flex items-center justify-center shadow-xl"
      >
        {/* Crosshair ring guides */}
        <div className="w-16 h-16 rounded-full border border-white/10 pointer-events-none" />
        {/* Analog Thumb Knob */}
        <div
          className="absolute w-14 h-14 rounded-full bg-amber-500/90 border-2 border-amber-200 shadow-lg pointer-events-none"
          style={{
            transform: `translate3d(${knobPos.x}px, ${knobPos.y}px, 0)`,
          }}
        />
      </div>

      {/* Right Thumb: Jump, Pull Partner, Sprint Lock, Ping */}
      <div className="pointer-events-auto flex items-end gap-3" style={{ touchAction: 'none' }}>
        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              actionsRef.current?.sendLocalPing();
            }}
            className="w-12 h-12 rounded-full bg-[#0b1120]/85 border border-sky-400/45 text-sky-300 flex items-center justify-center active:scale-95 transition-transform"
            aria-label={isFa ? 'علامت' : 'Ping'}
          >
            <MapPin className="w-5 h-5" />
          </button>

          <button
            type="button"
            onTouchStart={toggleSprintLock}
            className={`w-12 h-12 rounded-full border flex items-center justify-center active:scale-95 transition-transform ${
              sprintLocked
                ? 'bg-amber-500 border-amber-200 text-slate-950'
                : 'bg-[#0b1120]/85 border-white/25 text-slate-200'
            }`}
            aria-label={isFa ? 'اسپرینت' : 'Sprint'}
          >
            <Zap className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              actionsRef.current?.triggerVirtualPull();
            }}
            className="w-14 h-14 rounded-full bg-[#0b1120]/88 border-2 border-cyan-400/60 text-cyan-300 flex flex-col items-center justify-center active:scale-95 transition-transform shadow-lg"
            aria-label={isFa ? 'کشیدن' : 'Pull'}
          >
            <HandGrab className="w-5 h-5" />
            <span className="text-[10px] font-bold leading-none mt-0.5">
              {isFa ? 'بکش' : 'Pull'}
            </span>
          </button>

          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
              setJumpActive(true);
              actionsRef.current?.setVirtualJump(true);
            }}
            onTouchEnd={(e) => {
              e.stopPropagation();
              setJumpActive(false);
              actionsRef.current?.setVirtualJump(false);
            }}
            onTouchCancel={(e) => {
              e.stopPropagation();
              setJumpActive(false);
              actionsRef.current?.setVirtualJump(false);
            }}
            className={`w-[74px] h-[74px] rounded-full border-2 flex flex-col items-center justify-center shadow-2xl transition-transform ${
              jumpActive
                ? 'bg-amber-400 border-white text-slate-950 scale-95'
                : 'bg-amber-500/95 border-amber-200 text-slate-950'
            }`}
            aria-label={isFa ? 'پرش' : 'Jump'}
          >
            <ArrowUp className="w-7 h-7 stroke-[2.8]" />
            <span className="text-[11px] font-black leading-none">
              {isFa ? 'پرش' : 'JUMP'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
