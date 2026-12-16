import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_preview.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/box_problems.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/facing_compass.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/zone_corners.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noFacing = '';

class ZoneInspector extends StatelessWidget {
  const ZoneInspector({
    required this.scene,
    required this.layout,
    required this.index,
    required this.box,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final int index;
  final BoxDocument box;
  final StructureEditorController controller;

  void _edit(BoxDocument changed) => controller.edit(
    scene.structure,
    withBoxes(
      scene.structure,
      boxesOf(scene.structure).replace(index, changed),
    ),
  );

  void _setBoxes(IList<BoxDocument> boxes, StructureSelection selection) {
    controller.edit(scene.structure, withBoxes(scene.structure, boxes));
    controller.select(selection);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final boxes = boxesOf(scene.structure);
    final path = below(boxesPath(scene.name), index);
    final problems = problemsUnder(scene.problems, path);
    final state = boxState(box);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.structureZone(index + 1), style: theme.textStyles.subtitle()),
        Text(
          l10n.structureZoneOrder(index + 1, boxes.length),
          style: theme.textStyles.hint(),
        ),
        NameField(
          label: l10n.structureBlock,
          value: boxText(box, blockKey),
          names: scene.names,
          kind: .block,
          parameters: scene.choices,
          agentName: scene.agentName,
          isWrong: problemsUnder(problems, below(path, blockKey)).isNotEmpty,
          onChanged: (block) => _edit(withBoxText(box, blockKey, block)),
        ),
        ZoneCorners(
          box: box,
          path: path,
          problems: problems,
          span: zoneSpan(layout, index),
          sizes: sizeParameters(scene.parameters),
          onChanged: _edit,
        ),
        FacingCompass(
          facing: switch (boxText(box, facingKey)) {
            _noFacing => null,
            final facing => facing,
          },
          onChanged: (facing) =>
              _edit(withBoxText(box, facingKey, facing ?? _noFacing)),
        ),
        if (state.isNotEmpty)
          Wrap(
            spacing: theme.spacing.s1,
            runSpacing: theme.spacing.s1,
            children: [
              for (final MapEntry(:key, :value) in state.entries)
                InputChip(
                  label: Text('$key: $value'),
                  deleteButtonTooltipMessage: l10n.structureRemoveState(key),
                  onDeleted: () => _edit(withoutStateKey(box, key)),
                ),
            ],
          ),
        BoxProblems(path: path, problems: problems),
        Wrap(
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s2,
          children: [
            OutlinedButton.icon(
              onPressed: () => _setBoxes(
                withBoxCopied(boxes, index),
                ZoneSelected(index + 1),
              ),
              icon: const Icon(Icons.copy),
              label: Text(l10n.structureCopyZone),
            ),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                foregroundColor: theme.colors.destructive,
              ),
              onPressed: () =>
                  _setBoxes(boxes.removeAt(index), const NothingSelected()),
              icon: const Icon(Icons.delete_outline),
              label: Text(l10n.structureRemoveZone(index + 1)),
            ),
          ],
        ),
      ],
    );
  }
}
