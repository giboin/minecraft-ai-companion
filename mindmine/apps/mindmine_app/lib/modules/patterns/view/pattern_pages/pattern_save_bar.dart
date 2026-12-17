import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/entry_of.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_changes.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_draft_names.dart';
import 'package:mindmine/modules/patterns/infra/mutations/pattern_mutations.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_change_text.dart';
import 'package:mindmine/modules/patterns/view/pattern_scope_field.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _scopeWidth = 220.0;
const _checkDelay = Duration(milliseconds: 600);

class PatternSaveBar extends ConsumerStatefulWidget {
  const PatternSaveBar({
    required this.entry,
    required this.entries,
    required this.agentNames,
    required this.onSaved,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final ValueChanged<PatternIdentity> onSaved;

  @override
  ConsumerState<PatternSaveBar> createState() => _PatternSaveBarState();
}

class _PatternSaveBarState extends ConsumerState<PatternSaveBar> {
  String? _checkedText;
  Timer? _checkTimer;
  IList<PatternProblem>? _refused;

  @override
  void dispose() {
    _checkTimer?.cancel();
    super.dispose();
  }

  void _scheduleCheck(PatternDraft? draft) {
    _checkTimer?.cancel();
    if (draft == null) return;
    final text = documentText(draft.document);
    _checkTimer = Timer(_checkDelay, () {
      if (!mounted) return;
      setState(() {
        _checkedText = text;
        _refused = null;
      });
    });
  }

  Future<void> _save(PatternDraft draft) async {
    final identity = widget.entry.identity;
    final name = draftName(draft, widget.entry);
    final change = await runSavePattern(
      ref,
      document: draft.document,
      agentName: draft.agentName,
      replaces: replacedName(draft, widget.entry),
    );
    if (!mounted) return;
    switch (change) {
      case PatternChangeDone():
        final saved = savedIdentity(name, draft.agentName);
        ref.read(patternDraftsProvider.notifier)
          ..drop(identity)
          ..keep(saved, draft);
        setState(() => _refused = null);
        widget.onSaved(saved);
      case PatternChangeRefused(:final problems):
        setState(() => _refused = problems);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final identity = widget.entry.identity;
    ref.listen(
      patternDraftsProvider.select((drafts) => drafts[identity]),
      (_, draft) => _scheduleCheck(draft),
    );
    final draft = ref.watch(patternDraftsProvider)[identity];
    final saved = ref.watch(patternDocumentProvider(widget.entry)).value;
    if (draft == null ||
        saved == null ||
        documentText(draft.document) == documentText(saved)) {
      return const SizedBox.shrink();
    }
    final text = documentText(draft.document);
    final problems$ = ref.watch(
      patternProblemsProvider(
        documentText: _checkedText ?? text,
        agentName: draft.agentName,
      ),
    );
    final isChecked = _checkedText == text && problems$ is AsyncData;
    final problems = _refused ?? problems$.value ?? const IList.empty();
    final isSaving = ref.watch(savePatternMutation) is MutationPending;
    final name = draftName(draft, widget.entry);
    final changes = changeTexts(
      changesOfSave(
        draftPattern(name, draft.agentName),
        entries: widget.entries,
        agentNames: widget.agentNames,
      ),
      l10n,
    );

    return GlassPanel(
      padding: theme.edgeInsets.p3,
      child: Wrap(
        spacing: theme.spacing.s4,
        runSpacing: theme.spacing.s3,
        crossAxisAlignment: .center,
        children: [
          Text(
            switch ((isChecked, problems.length)) {
              (false, _) => l10n.editorChecking,
              (true, 0) => l10n.editorUnsavedChecked,
              (true, final count) => l10n.editorProblems(count),
            },
            style: theme.textStyles.bodyStrong(
              color: problems.isEmpty ? null : theme.colors.destructive,
            ),
          ),
          if ((_refused ?? const IList.empty()).text(l10n) case final refused?)
            Text(
              refused,
              style: theme.textStyles.hint(color: theme.colors.destructive),
            ),
          if (changes.isNotEmpty)
            Text(
              changes.join('\n'),
              style: theme.textStyles.hint(color: theme.colors.mutedForeground),
            ),
          SizedBox(
            width: MediaQuery.textScalerOf(context).scale(_scopeWidth),
            child: PatternScopeField(
              agentName: draft.agentName,
              agentNames: widget.agentNames,
              onChanged: (agentName) {
                setState(() => _refused = null);
                ref.read(patternDraftsProvider.notifier).keep(identity, (
                  document: draft.document,
                  agentName: agentName,
                ));
              },
            ),
          ),
          TextButton(
            onPressed: () => ref.read(patternDraftsProvider.notifier).keep(
              identity,
              (document: saved, agentName: widget.entry.agentName),
            ),
            child: Text(l10n.cancel),
          ),
          FilledButton(
            onPressed: isChecked && problems.isEmpty && !isSaving
                ? () => unawaited(_save(draft))
                : null,
            child: Text(l10n.editorSaveNamed(name)),
          ),
        ],
      ),
    );
  }
}
