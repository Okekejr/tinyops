# UX Review Checklist — Reference

Use this checklist when conducting a Full UX Review. Not every item applies to every screen, but each should be consciously considered.

## Pre-Review: Research

Before auditing, research how the best products handle this type of screen:
- [ ] Browsed 2-3 reference products for this screen type via WebFetch
- [ ] Identified what patterns they use and why
- [ ] Noted any creative/unique approaches worth adapting

## 1. Visual Design & Hierarchy
- [ ] Primary action is the most visually prominent element on screen
- [ ] Visual hierarchy guides the eye: title → key info → action → secondary
- [ ] Spacing follows 8px grid consistently
- [ ] Typography uses max 2 font families with clear size/weight roles
- [ ] Color is functional (not decorative) — semantic meanings are consistent
- [ ] Icons are consistent in style, weight, and meaning (one icon set)
- [ ] Borders and shadows are subtle and consistent
- [ ] No left-border accents (`border-l-2`/`border-l-4` with status colors) — use dots, badges, or background tints
- [ ] It looks premium — not like a default template or generic Bootstrap

## 2. Interaction Design
- [ ] Buttons have hover, active, focus, disabled, and loading states
- [ ] Clicks/taps respond instantly (<100ms visual feedback)
- [ ] Destructive actions require confirmation with clear consequences
- [ ] Undo is available where possible instead of confirmation dialogs
- [ ] Multi-step processes show progress indicators
- [ ] Forms show inline validation on blur, not just on submit
- [ ] Links and buttons are visually distinguishable from each other

## 3. Information Architecture
- [ ] Content is grouped by user mental model, not system model
- [ ] Labels use user language, not internal jargon or developer terms
- [ ] Important actions are discoverable without documentation
- [ ] Navigation structure is predictable — user knows where they'll end up
- [ ] Search is available when content exceeds ~20 items
- [ ] Breadcrumbs or wayfinding aids exist for deep hierarchies

## 4. States & Edge Cases
- [ ] Empty state designed: explains feature + guides first action + shows template/example
- [ ] Loading state designed: skeleton screens matching layout (not spinners)
- [ ] Error state designed: specific message + recovery action + consistent styling
- [ ] Success state designed: confirmation + what happens next
- [ ] Hover/focus states: clear affordance on interactive elements
- [ ] Disabled state: visually distinct + tooltip explaining why
- [ ] Long content: text truncation handled (ellipsis + expand or tooltip)
- [ ] No data: lists, tables, charts all have designed empty views
- [ ] Too much data: pagination/infinite scroll/virtualization in place

## 5. Motion & Animation
- [ ] Animations serve a function (feedback, attention, relationships, state)
- [ ] No decorative-only animations
- [ ] Micro-interactions: 100-200ms ease-out
- [ ] Transitions: 200-350ms ease-in-out
- [ ] Entrances slower than exits
- [ ] List items stagger on entrance (50-80ms between items)
- [ ] Only `transform` and `opacity` are animated (no layout thrashing)
- [ ] `prefers-reduced-motion` respected

## 6. Accessibility (WCAG 2.1 AA)
- [ ] Text contrast: 4.5:1 minimum (3:1 for large text)
- [ ] UI component contrast: 3:1 for borders, icons, focus indicators
- [ ] All interactive elements keyboard-reachable (Tab order logical)
- [ ] Focus indicators visible and styled (not default browser outline)
- [ ] Focus trapped inside modals/dialogs when open
- [ ] Focus returned to trigger element when overlay closes
- [ ] Screen reader: semantic HTML (nav, main, article, headings in order)
- [ ] Screen reader: ARIA labels where semantic HTML isn't enough
- [ ] Screen reader: live regions for dynamic content (toasts, updates)
- [ ] Forms: labels associated with inputs (not placeholder-only)
- [ ] Images: meaningful alt text (not "image" or "icon")
- [ ] Color not the only means of conveying information
- [ ] `prefers-color-scheme` respected (dark mode support)

## 7. Responsive Design
- [ ] Works on 375px width (iPhone SE) without horizontal scroll
- [ ] Touch targets: minimum 44x44pt
- [ ] Navigation adapts (sidebar → bottom nav, tabs → hamburger)
- [ ] Content priority shifts on mobile (less important deferred/hidden)
- [ ] Typography readable without zooming on mobile
- [ ] Images and media scale correctly
- [ ] Modals become full-screen or bottom sheets on mobile
- [ ] Forms use appropriate mobile keyboard types (email, number, tel)

## 8. Performance UX
- [ ] Skeleton screens during data loading
- [ ] Optimistic updates for common actions (toggle, like, save)
- [ ] Progressive loading (show what you have, load the rest)
- [ ] Lazy-load below-the-fold images and heavy content
- [ ] Smooth 60fps animations (no jank)
- [ ] No layout shift when content loads (space reserved)
- [ ] Critical content visible within 1 second

## 9. Delight & Personality
- [ ] Empty states have character (illustration, personality in copy)
- [ ] Success moments feel rewarding (subtle animation, encouraging copy)
- [ ] Copy has personality — not corporate or robotic
- [ ] At least one "unique touch" that competitors don't have
- [ ] Power user shortcuts (keyboard navigation, command palette)
- [ ] Loading states are interesting, not just functional
- [ ] Micro-interactions feel crafted (not default browser behavior)

## Post-Review: The Uniqueness Test

After completing the audit, ask:
- [ ] If I removed the logo, could I tell which product this is?
- [ ] Is there at least ONE thing about this screen that's genuinely creative?
- [ ] Would a design-conscious user notice the attention to detail?
- [ ] Does this feel like a $100M product or a weekend project?
