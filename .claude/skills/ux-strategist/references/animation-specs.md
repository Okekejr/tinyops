# Animation and Motion Specs - Reference

## CSS Implementation Reference

### Micro-Interactions (100-200ms)

```css
/* Button press */
.button {
  transition: transform 150ms ease-out, background-color 150ms ease-out;
}
.button:active {
  transform: scale(0.97);
}

/* Toggle switch */
.toggle-thumb {
  transition: transform 180ms ease-out;
}

/* Checkbox */
.checkbox-icon {
  transition: opacity 120ms ease-out, transform 120ms ease-out;
}
```

### Transitions (200-350ms)

```css
/* Modal open */
.modal-backdrop {
  transition: opacity 250ms ease-in-out;
}
.modal-content {
  transition: transform 300ms ease-in-out, opacity 250ms ease-in-out;
  transform: translateY(20px);
  opacity: 0;
}
.modal-content.open {
  transform: translateY(0);
  opacity: 1;
}

/* Page transition */
.page-enter {
  opacity: 0;
  transform: translateX(20px);
}
.page-enter-active {
  opacity: 1;
  transform: translateX(0);
  transition: opacity 300ms ease-in-out, transform 300ms ease-in-out;
}
.page-exit {
  opacity: 1;
}
.page-exit-active {
  opacity: 0;
  transition: opacity 200ms ease-in;
}
```

### Emphasis (300-500ms)

```css
/* Toast notification */
.toast {
  animation: slideInUp 400ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes slideInUp {
  from {
    transform: translateY(100%);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

/* Attention pulse */
.attention {
  animation: pulse 500ms ease-in-out;
}
@keyframes pulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.05); }
}
```

### Loading (800-1200ms, looped)

```css
/* Skeleton shimmer */
.skeleton {
  background: linear-gradient(
    90deg,
    var(--skeleton-base) 25%,
    var(--skeleton-shine) 50%,
    var(--skeleton-base) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1000ms linear infinite;
}
@keyframes shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

/* Spinner */
.spinner {
  animation: spin 800ms linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
```

### List Stagger (50-80ms delay per item)

```css
/* Staggered entrance */
.list-item {
  opacity: 0;
  transform: translateY(10px);
  animation: fadeInUp 300ms ease-out forwards;
}
.list-item:nth-child(1) { animation-delay: 0ms; }
.list-item:nth-child(2) { animation-delay: 60ms; }
.list-item:nth-child(3) { animation-delay: 120ms; }
.list-item:nth-child(4) { animation-delay: 180ms; }
.list-item:nth-child(5) { animation-delay: 240ms; }

@keyframes fadeInUp {
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
```

## React / Framer Motion Reference

```jsx
// Micro-interaction
<motion.button
  whileTap={{ scale: 0.97 }}
  transition={{ duration: 0.15 }}
>

// Modal
<AnimatePresence>
  {isOpen && (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      transition={{ duration: 0.3, ease: "easeInOut" }}
    />
  )}
</AnimatePresence>

// List stagger
<motion.ul
  initial="hidden"
  animate="visible"
  variants={{
    visible: { transition: { staggerChildren: 0.06 } },
  }}
>
  {items.map(item => (
    <motion.li
      key={item.id}
      variants={{
        hidden: { opacity: 0, y: 10 },
        visible: { opacity: 1, y: 0 },
      }}
      transition={{ duration: 0.3, ease: "easeOut" }}
    />
  ))}
</motion.ul>

// Spring animation for emphasis
<motion.div
  animate={{ scale: [1, 1.05, 1] }}
  transition={{ duration: 0.5, type: "spring", damping: 10 }}
/>
```

## Accessibility: Reduced Motion

Always respect the user's motion preferences:

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

```jsx
// React hook
const prefersReducedMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)'
).matches;

// Framer Motion
<motion.div
  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3 }}
/>
```

## Performance Guidelines

1. **Animate only `transform` and `opacity`** - These are GPU-composited and avoid layout/paint
2. **Avoid animating width, height, top, left** - These trigger layout recalculation
3. **Use `will-change` sparingly** - Apply only to elements that will animate soon, remove after
4. **Cap animations at 60fps** - Use `requestAnimationFrame` for JS animations
5. **Test on low-end devices** - Animations that perform well on flagship phones may stutter on budget devices
