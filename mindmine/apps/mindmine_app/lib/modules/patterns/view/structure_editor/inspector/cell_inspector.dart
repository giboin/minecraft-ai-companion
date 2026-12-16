import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/inspector/facing_compass.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';
import 'package:mindmine/shared/view/item_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _iconSize = 40.0;
const _stateSeparator = ' · ';

class CellInspector extends StatelessWidget {
  const CellInspector({
    required this.scene,
    required this.layout,
    required this.position,
    required this.controller,
    super.key,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final CellPosition position;
  final StructureEditorController controller;

  void _put(String block, String? facing) => controller.edit(
    scene.structure,
    withPut(
      scene.structure,
      position: position,
      block: block,
      facing: facing,
      putBy: (at) => cellAt(layout, at)?.box,
    ),
  );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final cell = cellAt(layout, position);
    final mark = markAt(layout, position);
    final written = cell == null ? null : writtenBlock(scene.structure, cell);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.structureCell, style: theme.textStyles.subtitle()),
        Text(
          l10n.structureCellWhere(
            position.right,
            position.up,
            position.forward,
          ),
          style: theme.textStyles.hint(),
        ),
        Row(
          spacing: theme.spacing.s3,
          children: [
            if (cell != null && !isDug(cell))
              ItemIcon(
                agentName: scene.agentName,
                itemName: cell.block,
                size: _iconSize,
              ),
            Expanded(
              child: Column(
                crossAxisAlignment: .start,
                children: [
                  Text(switch (cell) {
                    null => l10n.structureCellEmpty,
                    final shown when isDug(shown) => l10n.structureCellDug,
                    final shown => shown.block,
                  }, style: theme.textStyles.data()),
                  if (written != null && cell != null && written != cell.block)
                    Text(
                      l10n.structureWrittenAs(written),
                      style: theme.textStyles.caption(),
                    ),
                ],
              ),
            ),
          ],
        ),
        if (cell != null && cell.state.isNotEmpty)
          Text(
            cell.state.entries
                .map((entry) => '${entry.key}: ${entry.value}')
                .join(_stateSeparator),
            style: theme.textStyles.hint(),
          ),
        switch (cell?.box) {
          final box? => Align(
            alignment: .centerLeft,
            child: TextButton(
              onPressed: () => controller.select(ZoneSelected(box)),
              child: Text(l10n.structureCellByZone(box + 1)),
            ),
          ),
          null when cell != null => Text(
            l10n.structureCellByLayers,
            style: theme.textStyles.hint(),
          ),
          null => const SizedBox.shrink(),
        },
        if (mark != null)
          Align(
            alignment: .centerLeft,
            child: TextButton.icon(
              onPressed: () => controller.select(MarkSelected(mark)),
              icon: const Icon(Icons.place),
              label: Text(mark),
            ),
          ),
        FacingCompass(
          facing: cell?.facing,
          onChanged: switch ((cell, written)) {
            (final shown?, final block?) when !isDug(shown) => (facing) => _put(
              block,
              facing,
            ),
            _ => null,
          },
        ),
        Wrap(
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s2,
          children: [
            OutlinedButton(
              onPressed: () => _put(airBlock, null),
              child: Text(l10n.structureDig),
            ),
            OutlinedButton(
              onPressed: cell == null ? null : () => _put(keepBlock, null),
              child: Text(l10n.structureKeep),
            ),
          ],
        ),
      ],
    );
  }
}
