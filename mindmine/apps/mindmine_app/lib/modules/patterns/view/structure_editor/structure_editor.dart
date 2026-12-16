import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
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
  Timer? _layoutTimer;
  StructureLayout? _shown;

  PatternDraft? get _draft => ref.read(patternDraftsProvider)[widget.identity];

  String get _documentText => switch (_draft) {
    final draft? => documentText(draft.document),
    null => _noText,
  };

  @override
  void dispose() {
    _layoutTimer?.cancel();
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
    _layoutTimer?.cancel();
    _layoutTimer = Timer(_layoutDelay, () {
      if (mounted) setState(() => _laidOutText = documentText(document));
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
    final answer = ref
        .watch(
          structureLayoutProvider(
            documentText: _laidOutText,
            name: widget.name,
            args: _args,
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
      parameters: parametersOf(document),
      args: _args,
      refusal: switch (answer) {
        StructureNotLaidOut(:final reason, :final problems)
            when problems.isEmpty =>
          reason,
        StructureNotLaidOut() || StructureLaidOut() || null => null,
      },
      controller: _controller,
      onArgsChanged: (args) => setState(() => _args = args),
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
