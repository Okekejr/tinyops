# UX Review Checklist - Reference

## Full Review Checklist

Use this checklist when conducting a Full UX Review. Not every item applies to every screen, but each should be consciously considered.

### Information Architecture
- [ ] Content is grouped by user mental model, not system model
- [ ] Labels use user language, not internal jargon
- [ ] Important actions are discoverable without documentation
- [ ] Navigation structure is flat enough to minimize clicks to key content
- [ ] Breadcrumbs or other wayfinding aids are present for deep hierarchies

### Visual Design
- [ ] Visual hierarchy guides the eye to the primary action first
- [ ] Consistent spacing system (4px or 8px grid)
- [ ] Typography scale is limited to 4-5 sizes with clear roles
- [ ] Color usage is systematic (not ad-hoc per component)
- [ ] Icons are consistent in style, weight, and meaning

### Interaction Design
- [ ] Primary action is visually dominant on each screen
- [ ] Destructive actions require confirmation
- [ ] Undo is available where possible instead of confirmation dialogs
- [ ] Forms show inline validation, not just on submit
- [ ] Multi-step processes show progress indicators

### Responsive Design
- [ ] Touch targets meet minimum 44x44pt on mobile
- [ ] Content reflows gracefully (no horizontal scroll on mobile)
- [ ] Navigation adapts appropriately (e.g., hamburger on mobile)
- [ ] Images and media scale correctly
- [ ] Font sizes are readable without zooming

### Performance UX
- [ ] Skeleton screens or shimmer effects during loading
- [ ] Optimistic updates for common actions
- [ ] Pagination or infinite scroll for long lists
- [ ] Images are lazy-loaded below the fold
- [ ] Critical content is visible within 1 second

### Error Handling
- [ ] Error messages explain what happened in plain language
- [ ] Error messages suggest how to fix the problem
- [ ] Form errors highlight the specific field that needs attention
- [ ] Network errors offer a retry option
- [ ] 404 and empty states provide next-step guidance

### Accessibility
- [ ] Semantic HTML elements used correctly (nav, main, article, etc.)
- [ ] Heading hierarchy is logical (h1 > h2 > h3, no skipped levels)
- [ ] Focus order matches visual order
- [ ] Color is not the only means of conveying information
- [ ] Alt text is descriptive and meaningful (not "image" or "icon")
- [ ] ARIA roles and labels used where semantic HTML is insufficient
- [ ] Keyboard navigation works for all interactive elements

### Content
- [ ] Microcopy is helpful and human (not robotic)
- [ ] Action labels are specific ("Save draft" not just "Save")
- [ ] Empty states encourage the first action
- [ ] Tooltips provide context without being required for use
- [ ] Legal or compliance text is accessible but not obtrusive
