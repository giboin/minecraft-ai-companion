import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_plane.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/shared/view/item_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const planeCellSize = 48.0;
const _iconSize = 32.0;
const _ghostOpacity = 0.25;
const _cornerSize = 10.0;
const _markIconSize = 16.0;
const _selectedWidth = 2.0;
const _forward = 'forward';
const _right = 'right';
const _back = 'back';
const _left = 'left';

class PlaneCell extends StatelessWidget {
  const PlaneCell({
    required this.layout,
    required this.plane,
    required this.position,
    required this.behindAt,
    required this.agentName,
    required this.selection,
    required this.wrongBoxes,
    required this.stroke,
    required this.onTapped,
    super.key,
  });

  final StructureLayout layout;
  final StructurePlane plane;
  final CellPosition position;
  final CellPosition behindAt;
  final String? agentName;
  final StructureSelection selection;
  final ISet<int> wrongBoxes;
  final IList<CellPosition> stroke;
  final ValueChanged<CellPosition> onTapped;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final cell = cellAt(layout, position);
    final behind = cellAt(layout, behindAt);
    final mark = markAt(layout, position);
    final selection = this.selection;
    final isSelected =
        selection is CellSelected && selection.position == position;
    final isWrong = switch (cell?.box) {
      final box? => wrongBoxes.contains(box),
      null => false,
    };
    final turns = switch ((plane, cell?.facing)) {
      (.top, _forward) || (.front, _right) => 0,
      (.top, _right) => 1,
      (.top, _back) || (.front, _left) => 2,
      (.top, _left) => 3,
      _ => null,
    };

    return Semantics(
      button: true,
      selected: isSelected,
      label: l10n.structureCellLabel(
        position.right,
        position.up,
        position.forward,
        switch (cell) {
          null => l10n.structureCellEmpty,
          final shown when isDug(shown) => l10n.structureCellDug,
          final shown => shown.block,
        },
      ),
      onTap: () => onTapped(position),
      child: Container(
        width: planeCellSize,
        height: planeCellSize,
        decoration: BoxDecoration(
          color: stroke.contains(position)
              ? theme.colors.primary.withValues(alpha: _ghostOpacity)
              : theme.colors.input,
          border: .all(
            color: isSelected ? theme.colors.foreground : theme.colors.border,
            width: isSelected ? _selectedWidth : 1,
          ),
        ),
        child: Stack(
          alignment: .center,
          children: [
            switch ((cell, behind)) {
              (final dug?, _) when isDug(dug) => Icon(
                Icons.close,
                color: theme.colors.mutedForeground,
              ),
              (final shown?, _) => ItemIcon(
                agentName: agentName,
                itemName: shown.block,
                size: _iconSize,
              ),
              (null, final seen?) when !isDug(seen) => Opacity(
                opacity: _ghostOpacity,
                child: ItemIcon(
                  agentName: agentName,
                  itemName: seen.block,
                  size: _iconSize,
                ),
              ),
              _ => const SizedBox.shrink(),
            },
            if (turns != null)
              RotatedBox(
                quarterTurns: switch (plane) {
                  .top => turns,
                  .front => turns + 1,
                },
                child: Icon(
                  Icons.arrow_upward,
                  color: theme.colors.foreground,
                  shadows: [
                    Shadow(color: theme.colors.background, blurRadius: 3),
                  ],
                ),
              ),
            if (mark != null)
              Positioned(
                top: 0,
                left: 0,
                child: Tooltip(
                  message: mark,
                  child: Icon(
                    Icons.place,
                    size: _markIconSize,
                    color: theme.colors.primary,
                  ),
                ),
              ),
            if (isWrong)
              Positioned(
                top: 0,
                right: 0,
                child: SizedBox.square(
                  dimension: _cornerSize,
                  child: ColoredBox(color: theme.colors.destructive),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
