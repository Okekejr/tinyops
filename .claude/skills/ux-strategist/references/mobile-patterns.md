# Mobile UX Patterns - Reference

## Navigation Patterns

### Tab Bar (Bottom Navigation)
- **When to use**: 3-5 top-level destinations
- **Best practice**: Label every icon; highlight active tab; avoid more than 5 items
- **Reference**: Instagram, Spotify

### Hamburger Menu (Drawer)
- **When to use**: Secondary navigation with many items
- **Best practice**: Always pair with a visible primary navigation; do not hide core features
- **Reference**: Gmail (combines bottom tabs with drawer for secondary)

### Stack Navigation
- **When to use**: Hierarchical content (list > detail > sub-detail)
- **Best practice**: Back button always visible; swipe-back gesture on iOS; clear titles
- **Reference**: Apple Mail, Settings

## Input Patterns

### Smart Defaults
- Pre-fill fields with likely values based on context
- Use device capabilities (location, camera, contacts) to reduce typing
- Remember previous inputs for recurring forms

### Progressive Disclosure
- Show only essential fields initially
- Reveal advanced options on demand ("More options", "Advanced")
- Use expandable sections rather than separate screens for settings

### Bottom Sheet
- **When to use**: Secondary actions, filters, quick selections
- **Best practice**: Draggable with snap points; dismissible by swiping down; partial screen coverage
- **Reference**: Google Maps, Apple Maps

## Gesture Patterns

| Gesture | Common Use | Considerations |
|---------|-----------|----------------|
| Swipe right | Go back, reveal action | Must not conflict with system gestures |
| Swipe left | Delete, archive | Show action preview before commit |
| Pull down | Refresh content | Show loading indicator; limit to lists |
| Long press | Context menu, reorder | Provide haptic feedback; show visual cue |
| Pinch | Zoom | Reserve for media/maps; provide alt control |
| Double tap | Like, zoom | Keep action lightweight and undoable |

## Performance Patterns

### Skeleton Screens
- Mirror the layout of the actual content
- Use subtle shimmer animation (left-to-right, 1s cycle)
- Transition to real content with a fade (200ms)

### Optimistic Updates
- Apply the change to the UI immediately
- Show a subtle sync indicator if needed
- Revert gracefully if the server rejects the change
- Best for: likes, toggles, saves, status changes

### Offline Support
- Cache the most recent content for offline viewing
- Queue actions (writes, edits) for sync when connectivity returns
- Show a clear but non-blocking offline indicator
- Disable actions that cannot work offline (with explanation)

## Touch Target Guide

| Element | Minimum Size | Recommended Size | Spacing |
|---------|-------------|------------------|---------|
| Button | 44x44pt | 48x48pt | 8pt between targets |
| Icon button | 44x44pt | 48x48pt | 8pt between targets |
| List item | 44pt height | 48-56pt height | 1px separator |
| Text link | 44pt tap area | 48pt tap area | 16pt from other links |
| Checkbox/radio | 44x44pt tap area | 48x48pt tap area | 12pt between options |

## Platform Considerations

### iOS Conventions
- Bottom tab bar navigation
- Swipe-back gesture from left edge
- Large titles in navigation bars
- SF Symbols for icons
- System-provided haptic feedback

### Android / Material Design
- Bottom navigation or navigation drawer
- FAB (Floating Action Button) for primary action
- Material You dynamic color theming
- Back gesture from either edge (Android 13+)
- Predictive back animation

### Cross-Platform Strategy
- Respect platform conventions for navigation and gestures
- Use a shared design system for brand consistency
- Allow platform-specific adaptations for native feel
- Test on both platforms; do not assume identical behavior
