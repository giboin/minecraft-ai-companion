import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/palette/brush_chip.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The blocks at hand: those the boxes already put, then those taken lately.
IList<String> blocksAtHand(StructureScene scene, IList<String> recent) =>
    {
          ...boxesOf(scene.structure).map((box) => boxText(box, blockKey)),
          ...recent,
        }
        .where(
          (block) =>
              block.isNotEmpty && block != airBlock && block != keepBlock,
        )
        .toIList();

class BrushPanel extends StatelessWidget {
  const BrushPanel({required this.scene, required this.controller, super.key});

  final StructureScene scene;
  final StructureEditorController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.structureBrush, style: theme.textStyles.label()),
        NameField(
          label: l10n.structureBlock,
          value: controller.brush,
          names: scene.names,
          kind: .block,
          parameters: scene.choices,
          agentName: scene.agentName,
          onChanged: controller.pickBrush,
        ),
        Wrap(
          spacing: theme.spacing.s1,
          runSpacing: theme.spacing.s1,
          children: [
            for (final block in blocksAtHand(scene, controller.recentBlocks))
              BrushChip(
                block: block,
                args: scene.args,
                agentName: scene.agentName,
                isPicked: block == controller.brush,
                onPicked: () => controller.pickBrush(block),
              ),
          ],
        ),
      ],
    );
  }
}
