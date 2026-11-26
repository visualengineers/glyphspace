# Preprocessing wizard

_For contributors changing the wizard._

Paths are relative to `src/app/` unless they start with `src/`, `tools/` or `docs/`.

The wizard turns an uploaded CSV into a dataset for the dashboard. It runs entirely in the browser: Python (pandas, scikit-learn) in a Pyodide web worker, dimensionality reductions (DruidJS) in further workers. What happens when the user presses **Process** is in [Processing pipeline](processing-pipeline.md); how the wizard looks to users is in [Importing data](../user-guide/importing-data.md).

## Steps

The ordered step list is `WIZARD_STEPS` in `preprocessing-wizard/shared/constants/step-info.ts`. Code refers to steps by id, never by number ([ADR 0005](../decisions/0005-wizard-steps-referenced-by-id.md)); helpers `stepIndex`, `stepIdAt`, `stepNumber`, `stepLabel` convert.

| # | id | Title |
|---|----|-------|
| 1 | `upload` | Upload Data |
| 2 | `columns` | Select Columns |
| 3 | `features` | Configure Data & Features |
| 4 | `projection` | Projection |
| 5 | `appearance` | Glyphs & Color |
| 6 | `review` | Review & Process |

Steps 1–5 implement `WizardStep` (`preprocessing-wizard/shared/wizard-step.ts`) so the shell renders one navigation bar. The glyph features and the colour mapping chosen in Step 5 only set the dashboard's initial view; the dashboard's sidebar can change them later. The glyph shape picked in Step 5 (`selectedGlyphType`, star or flower) only changes the preview; it is not part of the dataset. The preview draws its shapes with the dashboard's `glyph/glyph-geometry.ts`, so axis order and petal shape match the canvas.

**Feature or metadata columns.** Step 2 sets each column's `role` (`ColumnRole` in `preprocessing-wizard/models/data-type.enum.ts`): a **feature** is encoded and can feed the projection, glyphs, colour and the dashboard's filters; **metadata** keeps its original values and is only shown in the tooltip, searched by the text filter and exported, never encoded or projected. Text and ID columns, and text/categorical/ID columns with more than 20 values of which ≥ 90 % are unique, start as metadata (`DATA_TYPE_CONFIG[…].defaultRole`, `preprocessing-wizard/services/column-defaults.ts`). Steps 3–5 list feature columns only; use `isFeatureColumn` / `isMetadataColumn` (`preprocessing-wizard/models/column-config.ts`) instead of checking `enabled` alone. Making a column metadata drops it from the colour and glyph mapping (`PreprocessingService.setColumnRole`, one undo entry). Continuing past Step 2 needs at least one feature column. Background: [ADR 0006](../decisions/0006-feature-and-metadata-column-roles.md), [ADR 0007](../decisions/0007-high-cardinality-columns-default-to-metadata.md).

## Shell (`preprocessing-wizard/preprocessing-wizard.component.ts`)

- **Dialog:** the root is `role="dialog"` / `aria-modal="true"`, labelled by the h1 `#wizard-dialog-title`. Focus moves to it on open, Tab is wrapped inside (`preprocessing-wizard/shared/dialog-focus.ts`), Escape closes the wizard unless a popup or the Start-over `<dialog>` is open, and focus returns to the opener in the menubar. The wizard chunk is lazy-loaded with `@defer` from `menubar/menubar.component.html`.
- **Step changes:** focus moves to the "Step N of 6" heading and the change is announced.
- **Announcements:** `preprocessing-wizard/shared/wizard-announcer.service.ts` (`WizardAnnouncer.announce(message, 'polite' | 'assertive')`). The shell renders the two always-present live regions; steps never create their own.
- **Deep links:** `PreprocessingService.goToStepWithScroll(id, anchorId)` (history hint "Show change", Review edit buttons, issue-card "Fix in step N"). The shell takes the anchor with `consumeScrollTarget()`, then scrolls to and focuses it after render. Anchors are `wizard-anchor-*` ids in the step templates.
- **Stepper:** `preprocessing-wizard/shared/progress-stepper/` — `<ol>` of buttons with `aria-current="step"`; completed steps show a summary from `preprocessing-wizard/shared/step-summaries.ts`. Which steps are completed and which can be opened comes from the settings (`preprocessing-wizard/shared/step-validity.ts`): a step is completed once the user moved past it and its settings are valid (the same rules as the steps' Continue buttons); every step up to the current one can be opened, a later one only when every step before it is valid and it is at most one beyond the furthest step opened (`furthestStep` in the state, which starts over for a new file and on reset). So an invalid setting, e.g. every column as metadata, can't be skipped through the stepper.
- **Title bar:** Undo, Redo (Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y; ignored in text fields, where the browser's own undo runs, and while processing; they do work on checkboxes, radios, sliders and selects, `preprocessing-wizard/shared/text-field.ts`), Start over (native `<dialog>` confirmation; also ends a processing run, see [Processing](#processing)), Close.
- **Step 2 → 3 transition:** Web Animations API, skipped under `prefers-reduced-motion`, cancelled on destroy.

## State and persistence

`preprocessing-wizard/services/preprocessing.service.ts` owns `PreprocessingState` (`preprocessing-wizard/models/preprocessing-state.ts`). State is saved to localStorage by `preprocessing-wizard/services/wizard-storage.ts` with a format version (currently 4), after every change and every step change; older saves are migrated by step id (the old 5-step layout's review step 4 becomes 5), columns saved without a `role` (before version 3) are restored as features, saves without an upload key (before version 4) use the file name, and projection settings that no longer exist (e.g. `trimapWeightAdj`) are dropped.

**Derived state follows the settings.** Two kinds of state are derived from the file and the settings, and `PreprocessingService` keeps them consistent in one place each: the processing result (`processedDataset`) is kept only while `processingInputsKey` (the stored upload, the item-image ZIP and everything `buildProcessingConfig` sends to Python) is the one it was computed from, checked in `updateState`; glyph, tooltip and colour references are dropped by `validateDependentReferences` after every change of the file or of a column's selection, role, encoding or type, and after a restore from storage. The feature names come from `predictEncodedFeatureNames` (`preprocessing-wizard/services/processing-config.ts`), which follows Python's encoding rule (`isOneHotEncoded`: None one-hot encodes text and categorical columns too). Column defaults and the "smart defaults" live in `preprocessing-wizard/services/column-defaults.ts`; the config sent to Python is built in `preprocessing-wizard/services/processing-config.ts`. The uploaded CSV and the optional item image ZIP are kept in IndexedDB by `preprocessing-wizard/services/wizard-file-store.ts`, so the wizard can put the CSV back into the worker after a reload ([Processing pipeline](processing-pipeline.md#1-upload-and-profile-step-1)). The saved format and its migrations are specified in [Wizard storage](../specs/wizard-storage.md).

## Undo / redo

- Every user action pushes exactly one snapshot (`pushHistory(label)`, capped at 50). Bulk actions use `updateColumnConfigs(changes, label)`; derived metadata such as outlier counts uses `updateColumnMetadata` and never creates an entry.
- `preprocessing-wizard/services/history-diff.ts` diffs snapshots and maps the changed field to a label, step id and anchor (`SETTING_META`) for the undo hint.
- Toast "Undo" buttons call `undoIfLatest(id)`, so they only revert their own action. `loadCSV` returns the id of the entry an upload recorded (none for a file put back after a page reload, which keeps the restored settings), and Step 1's "File replaced" toast uses it.
- An upload is stored under its own key (`uploadKey`): the file name, or `name (2).csv` etc. when an upload still referenced has that name. Undoing a re-upload of a corrected file under the same name therefore goes back to the old file, not to the old settings on the new content. An undo back to an upload a page reload lost sets `uploadMissing` again.
- While processing, undo/redo are no-ops (`holdProcessing()` / `whileProcessing(task)` keep `isProcessing` up until the whole primary run, FastMap included, finishes).
- The worker keeps uploaded CSVs for reprocessing; the service calls `DataProcessorService.pruneFiles(keep)` with every file name still referenced by the state or the undo/redo stacks, plus the chosen image ZIP, and prunes the file store to the same names (`WizardFileStore.prune`).

## Errors

`preprocessing-wizard/shared/constants/wizard-error-classes.ts` maps raw worker errors to classes with a cause, a fix and a target step:

| Class | Meaning | Fix in |
|---|---|---|
| K1 | Text values reached the numeric feature matrix | features |
| K2 | Cleaning removed every row | features |
| K3 | A column is constant or almost empty | columns |
| K4 | A neighbour parameter is ≥ the number of rows | projection |
| K5 | The glyph features don't fit the data: fewer than 3 or more than 8, or one the settings no longer produce (Python rejects both instead of replacing axes) | appearance |
| K6 | Time or memory limit | projection |
| K7 | A feature column has too many distinct values to one-hot encode (fix: use it as metadata) | columns |
| K8 | A fill value doesn't fit its column: not a number for a numeric column, or neither true nor false for a true/false column | features |

`classifyProcessingError` matches the exception line of a Python traceback only (`preprocessing-wizard/shared/worker-error-text.ts`), with quoted parts removed: they are the user's column names and values, so a column "Memory (GB)" does not make a fill-value error look like a memory limit. The generic time/memory class K6 is tested last. Step 1 shows the exception message of a failed upload, not the traceback. Unmatched errors fall back to a generic blocking issue. `detectPreflightIssues` warns before processing (K3, K4, K6). Failed background projections become dismissable warnings (`classifyBackgroundFailure`). The same classes in plain language for users: [Troubleshooting](../user-guide/troubleshooting.md).

## Processing

A processing run is owned by `ProcessingRunService` (`preprocessing-wizard/services/processing-run.service.ts`); Step 6 only starts it and renders it, so closing and reopening the wizard during a run shows that run. Each run keeps its own dataset, so whatever finishes later (a background projection above all) acts on its own run; a run whose file or settings change, or that a reset ends, is discarded and its background projections are cancelled. The worker, the order of operations, the projections and the hand-over to the dashboard are described in [Processing pipeline](processing-pipeline.md). The configuration sent to Python is specified in [Processing config](../specs/processing-config.md), the worker messages in [Worker protocol](../specs/worker-protocol.md).

**Hidden methods:** methods in `HIDDEN_PROJECTION_METHODS` (`preprocessing-wizard/steps/step4-projection-settings/projection-methods.ts`) are not offered in Step 4 and never run, summarised or warned about, even if a saved config enables them. LLE is hidden until druidjs fixes it (see the [wizard redesign spec](../specs/wizard-redesign.md#ausblick--offen-aber-nicht-im-umsetzungsrahmen)); TriMap has no parameters and runs with DruidJS's defaults.

## UI helpers

- **Popups:** help tooltips and method previews go through `preprocessing-wizard/shared/popup-coordinator.ts` — one popup at a time, opens on hover/focus/click, closes on Escape or outside click, 180 ms hover grace. Method previews (`preprocessing-wizard/shared/projection-preview/`) draw synthetic data with a framework-free engine in `engine/`.
- **Consequence hints (Step 3):** `preprocessing-wizard/steps/step3-configure-data-features/consequence-preview.ts` turns the column profile into text such as "12.4 – 98.1 → 0.00 – 1.00" or "Drops 132 of 5,000 rows".
- **Styles:** tokens in `src/styles/_variables.scss`, wizard mixins in `preprocessing-wizard/shared/_wizard-shared.scss`.
- **Step layout (Steps 2–6):** the step content is a column (`step-content-column`) and its main box takes the remaining height (`fill-step-height`): Step 2's table, Step 3's rail/well box, the two-column panels of Steps 4 and 5, Step 6's column table. All end at one bottom edge and grow with the window; lists scroll inside them, and the step itself only scrolls below the box's minimum height (header row + five rows) or in the stacked layout below 1024 px. Don't give these boxes fixed heights. Step 6 renders its button bar itself, sticky inside the scrolling work area, so its step, content and review section keep their content height (`min-height: auto`, not 0) and its column table counts only with its minimum height (`contain: size`); with `min-height: 0` the info box below the table slid under the bar and couldn't be scrolled to (#109). Every scroll container uses `scroll-y` (`position: relative` + `overflow-y: auto`): without the position, absolutely positioned children such as `.visually-hidden` labels escape the list and stretch the step. Specs check this with `mountInShellLayout` and `expectFillsStep` (`preprocessing-wizard/testing/preprocessing-test-helpers.ts`).

## Tests

How to run them is in [Testing](testing.md). For the wizard:

- Shared helpers in `preprocessing-wizard/testing/preprocessing-test-helpers.ts`: `createTestPreprocessingService()`, `createToastServiceSpy()`, and `mountInShellLayout` / `expectFillsStep` for the step layout. `src/testing/create-spy-obj.ts` builds typed spy objects.
- Processing runs: `processing-run.service.spec.ts` drives runs on stub collaborators (a projection whose result the test hands out later), e.g. a background projection of an opened dataset finishing after the next run. A seeded state needs an `uploadKey` besides `rawFileName`, or requests on the file fail.
- Python pipeline: `tools/tests/test_preprocessing_config.py` (each test runs with default pandas and with pandas-3 behaviour enabled; the wizard's option values are read from the TypeScript enums).
- Sample data for manual testing: "Try with sample data" in Step 1 (`src/assets/samples/wine-quality-red.csv`, regenerated by `tools/make-sample-csv.py`).
