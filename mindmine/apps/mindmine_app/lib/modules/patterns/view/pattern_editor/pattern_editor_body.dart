import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/mutations/pattern_mutations.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/editor_save_bar.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_form.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_problems_panel.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _checkDelay = Duration(milliseconds: 600);

class PatternEditorBody extends ConsumerStatefulWidget {
  const PatternEditorBody({
    required this.entry,
    required this.entries,
    required this.agentNames,
    required this.document,
    required this.shapes,
    required this.onSaved,
    required this.onStructureOpened,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final PatternDocument document;
  final IList<StepShape> shapes;
  final VoidCallback onSaved;
  final ValueChanged<String> onStructureOpened;

  @override
  ConsumerState<PatternEditorBody> createState() => _PatternEditorBodyState();
}

class _PatternEditorBodyState extends ConsumerState<PatternEditorBody> {
  late final PatternDraft? _draft = ref.read(
    patternDraftsProvider,
  )[widget.entry];
  late PatternDocument _document = _draft?.document ?? widget.document;
  late final _jsonController = TextEditingController(
    text: documentText(_document),
  );
  late String? _agentName = _draft == null
      ? widget.entry.agentName
      : _draft.agentName;
  late String _checkedText = _jsonController.text;
  bool _isJson = false;
  Timer? _checkTimer;
  PatternChangeRefused? _refusal;

  @override
  void dispose() {
    _checkTimer?.cancel();
    _jsonController.dispose();
    super.dispose();
  }

  void _keepDraft() => ref.read(patternDraftsProvider.notifier).keep(
    widget.entry,
    (document: _document, agentName: _agentName),
  );

  void _scheduleCheck(String text) {
    _checkTimer?.cancel();
    _checkTimer = Timer(_checkDelay, () {
      if (mounted) setState(() => _checkedText = text);
    });
  }

  void _editDocument(PatternDocument document) {
    final text = documentText(document);
    setState(() {
      _document = document;
      _refusal = null;
    });
    _jsonController.text = text;
    _keepDraft();
    _scheduleCheck(text);
  }

  void _editText(String text) {
    final document = parseDocument(text);
    setState(() {
      _document = document ?? _document;
      _refusal = null;
    });
    _keepDraft();
    _scheduleCheck(text);
  }

  Future<void> _save() async {
    final change = await runSavePattern(
      ref,
      document: _document,
      agentName: _agentName,
    );
    if (!mounted) return;
    switch (change) {
      case PatternChangeDone():
        ref.read(patternDraftsProvider.notifier).drop(widget.entry);
        widget.onSaved();
      case final PatternChangeRefused refusal:
        setState(() => _refusal = refusal);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final problems$ = ref.watch(
      patternProblemsProvider(
        documentText: _checkedText,
        agentName: _agentName,
      ),
    );
    final isChecked =
        _checkedText == _jsonController.text && problems$ is AsyncData;
    final problems =
        _refusal?.problems ?? problems$.value ?? const IList.empty();
    final name = textOf(_document, 'name');

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        Wrap(
          spacing: theme.spacing.s4,
          runSpacing: theme.spacing.s2,
          alignment: .spaceBetween,
          crossAxisAlignment: .center,
          children: [
            Text(l10n.editorTitle(name), style: theme.textStyles.headline()),
            SegmentedButton<bool>(
              segments: [
                ButtonSegment(value: false, label: Text(l10n.editorForm)),
                ButtonSegment(value: true, label: Text(l10n.editorJson)),
              ],
              selected: {_isJson},
              onSelectionChanged: (selection) =>
                  setState(() => _isJson = selection.firstOrNull ?? false),
            ),
          ],
        ),
        if (problems.isNotEmpty) PatternProblemsPanel(problems: problems),
        if (_isJson)
          TextField(
            controller: _jsonController,
            onChanged: _editText,
            maxLines: null,
            style: theme.textStyles.hint(),
          )
        else
          PatternForm(
            document: _document,
            shapes: widget.shapes,
            problems: problems,
            agentName: _agentName,
            onChanged: _editDocument,
            onStructureOpened: (structure) {
              _keepDraft();
              widget.onStructureOpened(structure);
            },
          ),
        EditorSaveBar(
          entry: widget.entry,
          entries: widget.entries,
          agentNames: widget.agentNames,
          agentName: _agentName,
          canSave: isChecked && problems.isEmpty,
          onScopeChanged: (agentName) {
            setState(() {
              _agentName = agentName;
              _refusal = null;
            });
            _keepDraft();
          },
          onSaved: () => unawaited(_save()),
        ),
      ],
    );
  }
}
