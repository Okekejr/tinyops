---
title: "Fixed dashboard crashes in private browsing mode"
slug: fix-private-browsing-crashes
date: 2026-05-14
category: fix
summary: "Resolved localStorage-related crashes in incognito/private browsing and eliminated visual flashes when loading dashboard pages with saved preferences."
highlight: false
featureUrl: /dashboard
image: null
---

Dashboard pages no longer crash when opened in private browsing or incognito mode. We migrated all raw localStorage access to safe wrappers that gracefully fall back to in-memory storage when the browser restricts access.

Additionally, saved period preferences (24h, 7d, 30d) no longer cause a visible flash when pages load. The dashboard now initializes with a consistent default and smoothly resolves your saved preference after mount.

- Period preferences now sync across tabs automatically
- Upgrade flow return paths are more resilient with extended timeouts and dual-storage backup
- A subtle notification appears if your browser prevents settings from persisting
