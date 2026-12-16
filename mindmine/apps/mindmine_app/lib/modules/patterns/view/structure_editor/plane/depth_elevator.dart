import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_plane.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _groundHeight = 3.0;

typedef _Floor = ({int depth, int blocks, bool isAbove});

// ignore: mindmine_lints/avoid_comments, a workaround
// The levels from the top down, the empty one to build higher first; or the
// slices from the far side to the bot.
IList<_Floor> _floors(StructureLayout layout, StructurePlane plane) =>
    switch (plane) {
      .top =>
        structureLevels(layout).indexed
            .map(
              (level) => (
                depth: level.$2.up,
                blocks: level.$2.blocks,
                isAbove: level.$1 == 0,
              ),
            )
            .toIList(),
      .front =>
        frontDepths(layout).reversed
            .map(
              (depth) => (
                depth: depth,
                blocks: blocksAtDepth(layout, plane, depth),
                isAbove: false,
              ),
            )
            .toIList(),
    };

class DepthElevator extends StatelessWidget {
  const DepthElevator({
    required this.plane,
    required this.layout,
    required this.depth,
    required this.onPicked,
    required this.onGroundMoved,
    super.key,
  });

  final StructurePlane plane;
  final StructureLayout layout;
  final int depth;
  final ValueChanged<int> onPicked;
  final ValueChanged<int>? onGroundMoved;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final onGroundMoved = this.onGroundMoved;
    final groundUnder = -layout.base;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s1,
      children: [
        Text(switch (plane) {
          .top => l10n.structureHeight,
          .front => l10n.structureSlices,
        }, style: theme.textStyles.label()),
        for (final floor in _floors(layout, plane)) ...[
          _FloorTile(
            title: switch (plane) {
              .top => l10n.structureLevel(floor.depth),
              .front => l10n.structureSlice(floor.depth),
            },
            subtitle: floor.isAbove
                ? l10n.structureLevelAbove
                : l10n.structureLevelBlocks(floor.blocks),
            isPicked: floor.depth == depth,
            onTap: () => onPicked(floor.depth),
          ),
          if (plane == .top && floor.depth == groundUnder)
            Row(
              spacing: theme.spacing.s2,
              children: [
                Expanded(
                  child: SizedBox(
                    height: _groundHeight,
                    child: ColoredBox(color: theme.colors.success),
                  ),
                ),
                Text(
                  l10n.structureGround(layout.base),
                  style: theme.textStyles.caption(color: theme.colors.success),
                ),
              ],
            ),
        ],
        if (plane == .top && onGroundMoved != null)
          Wrap(
            spacing: theme.spacing.s1,
            children: [
              TextButton.icon(
                onPressed: () => onGroundMoved(layout.base - 1),
                icon: const Icon(Icons.arrow_upward),
                label: Text(l10n.structureGroundUp),
              ),
              TextButton.icon(
                onPressed: () => onGroundMoved(layout.base + 1),
                icon: const Icon(Icons.arrow_downward),
                label: Text(l10n.structureGroundDown),
              ),
            ],
          ),
      ],
    );
  }
}

class _FloorTile extends StatelessWidget {
  const _FloorTile({
    required this.title,
    required this.subtitle,
    required this.isPicked,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final bool isPicked;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Semantics(
      selected: isPicked,
      child: AppTap(
        onTap: onTap,
        semanticLabel: '$title, $subtitle',
        child: Container(
          constraints: const BoxConstraints(
            minHeight: kMinInteractiveDimension,
          ),
          padding: .symmetric(
            horizontal: theme.spacing.s3,
            vertical: theme.spacing.s1,
          ),
          decoration: BoxDecoration(
            color: isPicked ? theme.colors.secondary : null,
            borderRadius: const .all(.circular(ThemeSurfaces.wellRadius)),
            border: .all(
              color: isPicked ? theme.colors.primary : theme.colors.border,
            ),
          ),
          child: Column(
            crossAxisAlignment: .start,
            mainAxisAlignment: .center,
            children: [
              Text(title, style: theme.textStyles.label()),
              Text(subtitle, style: theme.textStyles.caption()),
            ],
          ),
        ),
      ),
    );
  }
}
