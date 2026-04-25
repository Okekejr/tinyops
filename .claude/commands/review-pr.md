# Review PR Assistant

Help guide the user through reviewing a PR by analyzing file changes and organizing them into a prioritized review map.

## Steps

1. **Identify the PR**: If a PR number is provided as an argument, use it. Otherwise, check for an open PR on the current branch using `gh pr list --head <current-branch>`.

2. **Get file diff stats**: Run `gh pr diff <PR_NUMBER> --stat` to get the list of all changed files with their change counts.

3. **Categorize files into groups**: Organize files into logical groups based on type and nature of changes:

   **Priority 1 - Core Logic Changes** (Review First)
   - New/modified service files, controllers, modules
   - Business logic changes
   - Database schema changes and migrations
   - API endpoints

   **Priority 2 - Shared/Library Changes**
   - Changes in shared packages or libraries
   - These affect multiple parts of the application

   **Priority 3 - UI Changes**
   - Frontend component and page changes
   - Styling changes

   **Priority 4 - Test Files**
   - New test files
   - Modified test files with significant changes

   **Priority 5 - Configuration & Scripts**
   - Environment configs
   - Build tool configs
   - Package dependency changes
   - CI/CD workflow changes

   **Priority 6 - Generated/Auto-Updated**
   - Lock files
   - Generated type files
   - Auto-generated output

4. **Present the review map**:

```
## PR Review Map: #<PR_NUMBER>

**Total files to review:** X remaining

---

### Priority 1: Core Logic Changes (X files)
> Review these first - they contain the main business logic changes

- `path/to/file` (+X/-Y lines) - Brief description

### Priority 2: Shared/Library Changes (X files)
> Changes that affect multiple parts of the application

- ...

(continue for each non-empty priority group)

---

**Suggested review order:**
1. Start with Priority 1 to understand the core changes
2. Check Priority 4 tests to understand expected behavior
3. Review remaining priorities as needed

**Would you like me to:**
- [ ] Summarize what changed in a specific file?
- [ ] Explain the relationship between certain files?
- [ ] Generate a QA checklist?
```

## Notes

- Always show file paths relative to repository root
- Include line change counts for each file
- Skip empty categories
- Group files within each category by directory when there are many
- Highlight files with large changes or in critical paths