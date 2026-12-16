import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/preview_args_bar.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_header.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_panes.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class StructureBody extends StatelessWidget {
  const StructureBody({
    required this.entryName,
    required this.scene,
    required this.parameters,
    required this.args,
    required this.refusal,
    required this.controller,
    required this.onArgsChanged,
    super.key,
  });

  final String entryName;
  final StructureScene scene;
  final IMap<String, ParameterDocument> parameters;
  final IMap<String, String> args;
  final String? refusal;
  final StructureEditorController controller;
  final ValueChanged<IMap<String, String>> onArgsChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final layout = scene.layout;
    final refusal = this.refusal;

    return CallbackShortcuts(
      bindings: {
        const SingleActivator(.keyZ, meta: true): () =>
            controller.undo(scene.structure),
        const SingleActivator(.keyZ, meta: true, shift: true): () =>
            controller.redo(scene.structure),
        const SingleActivator(.keyZ, control: true): () =>
            controller.undo(scene.structure),
        const SingleActivator(.keyY, control: true): () =>
            controller.redo(scene.structure),
      },
      child: Focus(
        child: ListenableBuilder(
          listenable: controller,
          builder: (context, _) => Column(
            crossAxisAlignment: .stretch,
            spacing: theme.spacing.s4,
            children: [
              StructureHeader(scene: scene, controller: controller),
              PreviewArgsBar(
                parameters: parameters,
                args: args,
                problems: scene.previewProblems,
                onChanged: onArgsChanged,
              ),
              if (refusal != null)
                Text(
                  l10n.structureNoLayout(refusal),
                  style: theme.textStyles.body(color: theme.colors.destructive),
                ),
              if (layout == null && refusal == null)
                const Center(child: CircularProgressIndicator())
              else if (layout != null)
                StructurePanes(
                  scene: scene,
                  layout: layout,
                  controller: controller,
                ),
              Text(
                l10n.structureDraftNote(entryName),
                style: theme.textStyles.hint(),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
