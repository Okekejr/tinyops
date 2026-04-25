# Three-Lens Evaluation Framework - Reference

## Purpose

The three-lens framework ensures that every significant decision is examined from Business, Tech, and UX perspectives before committing resources. It prevents the common failure mode of optimizing for one dimension at the expense of others.

## When to Apply

Apply the full three-lens evaluation for:
- New feature development (anything requiring more than 1 day of work)
- Architecture decisions that affect system boundaries
- Third-party service integrations
- Pricing or packaging changes
- Market expansion decisions

For smaller decisions, a lightweight "gut-check" across all three lenses is sufficient.

## Scoring Guide

### Business Lens Scoring

| Score | Meaning |
|-------|---------|
| 5 | Directly drives primary revenue metric; strong competitive moat |
| 4 | Clear revenue impact or significant strategic positioning |
| 3 | Supports revenue indirectly; necessary but not differentiating |
| 2 | Marginal business impact; primarily operational |
| 1 | No clear business case; may be tech or UX driven only |

### Tech Lens Scoring

| Score | Meaning |
|-------|---------|
| 5 | Clean architecture fit; reduces tech debt; enables future velocity |
| 4 | Good fit with minor compromises; manageable complexity |
| 3 | Acceptable; standard implementation with no major concerns |
| 2 | Introduces meaningful complexity or debt; requires future cleanup |
| 1 | High risk; significant debt; blocks future architectural evolution |

### UX Lens Scoring

| Score | Meaning |
|-------|---------|
| 5 | Eliminates major pain point; measurably improves core user flow |
| 4 | Noticeable improvement to user experience; reduces friction |
| 3 | Neutral to slightly positive UX impact |
| 2 | Adds complexity to user experience; requires user learning |
| 1 | Degrades user experience; adds friction to core flows |

## Conflict Resolution

When lenses conflict (which is common), apply these principles:

1. **Business always gets a voice** - A 1/5 business score requires explicit justification for proceeding
2. **Tech debt is real debt** - A 1/5 tech score means you are borrowing against future velocity
3. **UX drives retention** - A 1/5 UX score means you may win the deal but lose the customer
4. **The founder call** - When scores conflict, state the tradeoff explicitly and own the decision

## Examples of Lens Conflicts

### Speed vs. Quality (Business 5, Tech 2, UX 4)
- Shipping fast to capture market opportunity
- Accept tech debt with a documented payback plan
- Set a calendar reminder to address the debt

### Platform vs. Feature (Business 2, Tech 5, UX 2)
- Building infrastructure that enables future features
- Only justified if 3+ planned features depend on it
- Otherwise, defer until the need is proven

### Polish vs. Progress (Business 3, Tech 3, UX 5)
- Investing in UX refinement over new features
- Justified when retention metrics show drop-off
- Not justified when acquisition is the primary bottleneck
