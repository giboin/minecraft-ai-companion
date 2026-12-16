import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_preview.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/structure_heroes.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_body.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noText = '';
const _layoutDelay = Duration(milliseconds: 400);
const _previewDelay = Duration(milliseconds: 150);

class StructureEditor extends ConsumerStatefulWidget {
  const StructureEditor({
    required this.identity,
    required this.name,
    required this.onClosed,
    super.key,
  });

  final PatternIdentity identity;
  final String name;
  final VoidCallback onClosed;

  @override
  ConsumerState<StructureEditor> createState() => _StructureEditorState();
}

class _StructureEditorState extends ConsumerState<StructureEditor> {
  late String _laidOutText = _documentText;
  late final _controller = StructureEditorController(onEdited: _editStructure);
  IMap<String, String> _args = const IMap.empty();
  IMap<String, String> _laidOutArgs = const IMap.empty();
  Timer? _layoutTimer;
  Timer? _previewTimer;
  StructureLayout? _shown;

  PatternDraft? get _draft => ref.read(patternDraftsProvider)[widget.identity];

  String get _documentText => switch (_draft) {
    final draft? => documentText(draft.document),
    null => _noText,
  };

  @override
  void dispose() {
    _layoutTimer?.cancel();
    _previewTimer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _editStructure(StructureDocument structure) {
    final draft = _draft;
    if (draft == null) return;
    final document = withStructure(draft.document, widget.name, structure);
    ref.read(patternDraftsProvider.notifier).keep(widget.identity, (
      document: document,
      agentName: draft.agentName,
    ));
  }

  // ignore: mindmine_lints/avoid_comments, a workaround
  // The grid follows each change of the draft, also one made out of the
  // editor (the save bar cancels it), once the typing stops.
  void _layOutLater(PatternDocument document) {
    _layoutTimer?.cancel();
    _layoutTimer = Timer(_layoutDelay, () {
      if (mounted) setState(() => _laidOutText = documentText(document));
    });
  }

  // ignore: mindmine_lints/avoid_comments, a workaround
  // A drag of a slider gives a value at each step: the server lays out only
  // the value where the drag stops.
  void _changeArgs(IMap<String, String> args) {
    setState(() => _args = args);
    _previewTimer?.cancel();
    _previewTimer = Timer(_previewDelay, () {
      if (mounted) setState(() => _laidOutArgs = args);
    });
  }

  void _keepDefaults() {
    final draft = _draft;
    if (draft == null) return;
    final document = withPreviewDefaults(draft.document, _args);
    ref.read(patternDraftsProvider.notifier).keep(widget.identity, (
      document: document,
      agentName: draft.agentName,
    ));
    _previewTimer?.cancel();
    setState(() {
      _args = const IMap.empty();
      _laidOutArgs = const IMap.empty();
      _laidOutText = documentText(document);
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final draft = ref.watch(patternDraftsProvider)[widget.identity];
    if (draft == null) {
      return Text(l10n.patternNoAnswer, style: theme.textStyles.body());
    }
    final document = draft.document;
    ref.listen(
      patternDraftsProvider.select(
        (drafts) => drafts[widget.identity]?.document,
      ),
      (_, changed) {
        if (changed != null) _layOutLater(changed);
      },
    );
    final answer = ref
        .watch(
          structureLayoutProvider(
            documentText: _laidOutText,
            name: widget.name,
            args: previewArgs(document, _laidOutArgs),
          ),
        )
        .value;
    // ignore: mindmine_lints/avoid_comments, a workaround
    // An impossible value typed keeps the last grid: its field says why.
    if (answer case StructureLaidOut(:final layout)) _shown = layout;

    final body = StructureBody(
      backLabel: widget.identity.name,
      onClosed: widget.onClosed,
      scene: StructureScene(
        name: widget.name,
        structure: structureOf(document, widget.name),
        layout: _shown,
        names: ref.watch(patternNamesProvider(draft.agentName)).value ?? .empty,
        choices: choiceParameters(document),
        parameters: parametersOf(document),
        agentName: draft.agentName,
        problems:
            ref
                .watch(
                  patternProblemsProvider(
                    documentText: _laidOutText,
                    agentName: draft.agentName,
                  ),
                )
                .value ??
            const IList<PatternProblem>.empty(),
        previewProblems: switch (answer) {
          StructureLaidOut(:final layout) => layout.problems,
          StructureNotLaidOut(:final problems) => problems,
          null => const IList.empty(),
        },
      ),
      args: _args,
      refusal: switch (answer) {
        StructureNotLaidOut(:final reason, :final problems)
            when problems.isEmpty =>
          reason,
        StructureNotLaidOut() || StructureLaidOut() || null => null,
      },
      controller: _controller,
      onArgsChanged: _changeArgs,
      onDefaultsKept: _keepDefaults,
    );

    return SingleChildScrollView(
      child: Stack(
        children: [
          Positioned.fill(child: StructureBackground(name: widget.name)),
          Padding(padding: theme.edgeInsets.p4, child: body),
        ],
      ),
    );
  }
}
