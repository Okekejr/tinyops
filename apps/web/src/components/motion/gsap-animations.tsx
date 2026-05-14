'use client';

import { useRef, useLayoutEffect } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(ScrollTrigger);
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface GSAPRevealProps {
  children: React.ReactNode;
  className?: string;
  from?: gsap.TweenVars;
  to?: gsap.TweenVars;
  delay?: number;
  duration?: number;
  ease?: string;
  scrollStart?: string;
  once?: boolean;
}

export function GSAPReveal({
  children,
  className,
  from = { opacity: 0, y: 60 },
  to = { opacity: 1, y: 0 },
  delay = 0,
  duration = 0.8,
  ease = 'power3.out',
  scrollStart = 'top 85%',
  once = false,
}: GSAPRevealProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) {
      if (ref.current) gsap.set(ref.current, { opacity: 1 });
      return;
    }
    const el = ref.current;
    if (!el) return;

    const tween = gsap.fromTo(el, from, {
      ...to,
      duration,
      delay,
      ease,
      scrollTrigger: {
        trigger: el,
        start: scrollStart,
        toggleActions: 'play none none none',
        once,
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className} style={{ opacity: 0 }}>{children}</div>;
}

export function GSAPParallax({
  children,
  className,
  speed = 0.3,
}: {
  children: React.ReactNode;
  className?: string;
  speed?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;

    const tween = gsap.to(el, {
      y: () => -ScrollTrigger.maxScroll(window) * speed * 0.1,
      ease: 'none',
      scrollTrigger: {
        trigger: el,
        start: 'top bottom',
        end: 'bottom top',
        scrub: true,
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}

export function GSAPStagger({
  children,
  className,
  selector = ':scope > *',
  stagger = 0.12,
  from = { opacity: 0, y: 40 },
  to = { opacity: 1, y: 0 },
}: {
  children: React.ReactNode;
  className?: string;
  selector?: string;
  stagger?: number;
  from?: gsap.TweenVars;
  to?: gsap.TweenVars;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) {
      if (ref.current) {
        const items = ref.current.querySelectorAll(selector);
        gsap.set(items, { opacity: 1, y: 0 });
      }
      return;
    }
    const el = ref.current;
    if (!el) return;

    const items = el.querySelectorAll(selector);
    gsap.set(items, from);

    const tween = gsap.to(items, {
      ...to,
      duration: 0.6,
      stagger,
      ease: 'power3.out',
      scrollTrigger: {
        trigger: el,
        start: 'top 80%',
        toggleActions: 'play none none none',
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}

export function GSAPCounter({
  target,
  duration = 2,
  suffix = '',
  prefix = '',
  className,
}: {
  target: number;
  duration?: number;
  suffix?: string;
  prefix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const counterRef = useRef({ value: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (prefersReducedMotion()) {
      el.textContent = `${prefix}${target.toLocaleString()}${suffix}`;
      return;
    }

    const tween = gsap.to(counterRef.current, {
      value: target,
      duration,
      ease: 'power2.out',
      scrollTrigger: {
        trigger: el,
        start: 'top 85%',
        toggleActions: 'play none none none',
      },
      onUpdate: () => {
        el.textContent = `${prefix}${Math.round(counterRef.current.value).toLocaleString()}${suffix}`;
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <span ref={ref} className={className}>0</span>;
}

export function GSAPGradientReveal({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;

    gsap.set(el, { '--glow-opacity': 0 });
    const tween = gsap.to(el, {
      '--glow-opacity': 1,
      duration: 1.2,
      ease: 'power2.inOut',
      scrollTrigger: {
        trigger: el,
        start: 'top 75%',
        toggleActions: 'play none none none',
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}

export function GSAPScrollProgress({
  children,
  className,
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (prefersReducedMotion()) {
      gsap.set(el, { scaleY: 1 });
      return;
    }

    gsap.set(el, { scaleY: 0, transformOrigin: 'top' });
    const tween = gsap.to(el, {
      scaleY: 1,
      ease: 'none',
      scrollTrigger: {
        trigger: el.parentElement,
        start: 'top 80%',
        end: 'bottom 20%',
        scrub: true,
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}

export function GSAPLineDraw({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    const el = ref.current;
    if (!el) return;

    gsap.set(el, { clipPath: 'inset(0 100% 0 0)' });
    const tween = gsap.to(el, {
      clipPath: 'inset(0 0% 0 0)',
      duration: 1,
      ease: 'power2.inOut',
      scrollTrigger: {
        trigger: el,
        start: 'top 80%',
        toggleActions: 'play none none none',
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}
