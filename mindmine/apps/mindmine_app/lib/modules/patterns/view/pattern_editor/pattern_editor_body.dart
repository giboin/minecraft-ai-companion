import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_draft_names.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_form.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_problems_panel.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _checkDelay = Duration(milliseconds: 600);

class PatternEditorBody extends ConsumerStatefulWidget {
  const PatternEditorBody({
    required this.entry,
    required this.saved,
    required this.shapes,
    required this.onStructureOpened,
    super.key,
  });

  final PatternEntry entry;
  final PatternDocument saved;
  final IList<StepShape> shapes;
  final ValueChanged<String> onStructureOpened;

  @override
  ConsumerState<PatternEditorBody> createState() => _PatternEditorBodyState();
}

class _PatternEditorBodyState extends ConsumerState<PatternEditorBody> {
  late final _jsonController = TextEditingController(
    text: documentText(_draft.document),
  );
  late String _checkedText = _jsonController.text;
  bool _isJson = false;
  Timer? _checkTimer;

  PatternDraft get _draft => draftOrSaved(
    ref.read(patternDraftsProvider)[widget.entry.identity],
    widget.entry,
    widget.saved,
  );

  @override
  void dispose() {
    _checkTimer?.cancel();
    _jsonController.dispose();
    super.dispose();
  }

  void _keep(PatternDocument document) =>
      ref.read(patternDraftsProvider.notifier).keep(widget.entry.identity, (
        document: document,
        agentName: _draft.agentName,
      ));

  void _scheduleCheck(String text) {
    _checkTimer?.cancel();
    _checkTimer = Timer(_checkDelay, () {
      if (mounted) setState(() => _checkedText = text);
    });
  }

  void _editText(String text) {
    final document = parseDocument(text);
    if (document != null) _keep(document);
    _scheduleCheck(text);
  }

  // ignore: mindmine_lints/avoid_comments, a workaround
  // The structure editor and the save bar change the draft too: the JSON
  // follows them, but not a text that the player types and that does not
  // parse yet.
  void _follow(PatternDraft? draft) {
    final text = documentText((draft ?? _draft).document);
    final typed = parseDocument(_jsonController.text);
    if (typed == null || documentText(typed) != text) {
      _jsonController.text = text;
    }
    _scheduleCheck(text);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    ref.listen(
      patternDraftsProvider.select((drafts) => drafts[widget.entry.identity]),
      (_, draft) => _follow(draft),
    );
    final draft = draftOrSaved(
      ref.watch(
        patternDraftsProvider.select((drafts) => drafts[widget.entry.identity]),
      ),
      widget.entry,
      widget.saved,
    );
    final problems =
        ref
            .watch(
              patternProblemsProvider(
                documentText: _checkedText,
                agentName: draft.agentName,
              ),
            )
            .value ??
        const IList.empty();

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        Align(
          alignment: .centerLeft,
          child: SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: false, label: Text(l10n.editorForm)),
              ButtonSegment(value: true, label: Text(l10n.editorJson)),
            ],
            selected: {_isJson},
            showSelectedIcon: false,
            onSelectionChanged: (selection) =>
                setState(() => _isJson = selection.firstOrNull ?? false),
          ),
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
            document: draft.document,
            shapes: widget.shapes,
            problems: problems,
            agentName: draft.agentName,
            onChanged: _keep,
            onStructureOpened: (structure) {
              _keep(draft.document);
              widget.onStructureOpened(structure);
            },
          ),
      ],
    );
  }
}
