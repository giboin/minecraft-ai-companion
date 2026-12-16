import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/preview_name.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/zones/zone_colors.dart';
import 'package:mindmine/shared/view/item_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _iconSize = 24.0;
const _swatchSize = 10.0;
const _dotSize = 8.0;

class ZoneRow extends StatelessWidget {
  const ZoneRow({
    required this.index,
    required this.box,
    required this.span,
    required this.args,
    required this.agentName,
    required this.isSelected,
    required this.isWrong,
    required this.onSelected,
    required this.onHovered,
    super.key,
  });

  final int index;
  final BoxDocument box;
  final CellSpan? span;
  final IMap<String, String> args;
  final String? agentName;
  final bool isSelected;
  final bool isWrong;
  final VoidCallback onSelected;
  final ValueChanged<int?> onHovered;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final number = index + 1;
    final block = boxText(box, blockKey);
    final span = this.span;

    return MouseRegion(
      onEnter: (_) => onHovered(index),
      onExit: (_) => onHovered(null),
      child: AppTap(
        onTap: onSelected,
        semanticLabel: l10n.structureZoneLabel(number, block),
        child: Container(
          constraints: const BoxConstraints(
            minHeight: kMinInteractiveDimension,
          ),
          padding: .symmetric(horizontal: theme.spacing.s2),
          decoration: BoxDecoration(
            color: isSelected ? theme.colors.secondary : null,
            borderRadius: const .all(.circular(ThemeSurfaces.wellRadius)),
            border: .all(
              color: isSelected ? theme.colors.primary : Colors.transparent,
            ),
          ),
          child: Row(
            spacing: theme.spacing.s2,
            children: [
              ReorderableDragStartListener(
                index: index,
                child: Icon(
                  Icons.drag_indicator,
                  color: theme.colors.mutedForeground,
                ),
              ),
              Container(
                width: _swatchSize,
                height: _swatchSize,
                color: zoneColor(index),
              ),
              Text('$number', style: theme.textStyles.caption()),
              switch (block) {
                airBlock || keepBlock => SizedBox.square(
                  dimension: _iconSize,
                  child: Icon(
                    block == airBlock ? Icons.close : Icons.lock_outline,
                    color: theme.colors.mutedForeground,
                  ),
                ),
                _ => ItemIcon(
                  agentName: agentName,
                  itemName: previewName(block, args),
                  size: _iconSize,
                ),
              },
              Expanded(
                child: Column(
                  crossAxisAlignment: .start,
                  children: [
                    Text(
                      block,
                      style: theme.textStyles.data(),
                      maxLines: 1,
                      overflow: .ellipsis,
                    ),
                    Text(
                      span == null
                          ? l10n.structureZoneEmpty
                          : l10n.structureZoneSize(
                              span.to.right - span.from.right + 1,
                              span.to.up - span.from.up + 1,
                              span.to.forward - span.from.forward + 1,
                            ),
                      style: theme.textStyles.caption(),
                    ),
                  ],
                ),
              ),
              if (isWrong)
                Container(
                  width: _dotSize,
                  height: _dotSize,
                  decoration: BoxDecoration(
                    color: theme.colors.destructive,
                    shape: .circle,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
