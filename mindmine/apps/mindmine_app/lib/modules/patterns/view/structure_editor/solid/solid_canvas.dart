import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/block_color.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';
import 'package:mindmine/modules/patterns/domain/usecases/solid_mesh.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/infra/structure_looks_providers.dart';
import 'package:mindmine/modules/patterns/infra/texture_atlas.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/block_colors.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_painter.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/zones/zone_colors.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _airAlpha = 0.12;
const _air = Color(0xFFFFFFFF);

enum SolidColoring { block, zone }

typedef SolidLook = ({int cut, SolidColoring coloring, bool isAirShown});

class SolidCanvas extends ConsumerWidget {
  const SolidCanvas({
    required this.layout,
    required this.look,
    required this.orbit,
    required this.agentName,
    super.key,
  });

  final StructureLayout layout;
  final SolidLook look;
  final ValueListenable<Orbit> orbit;
  final String? agentName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final looks = ref
        .watch(structureLooksProvider(agentName: agentName, layout: layout))
        .value;
    final colors = watchBlockColors(
      ref,
      agentName: agentName,
      blocks: layout.cells.map((cell) => cell.block),
    );
    final blocks = layout.cells.indexed
        .where(
          (indexed) =>
              indexed.$2.position.up <= look.cut &&
              (look.isAirShown || !isDug(indexed.$2)),
        )
        .map((indexed) {
          final (index, cell) = indexed;
          final key = looks?.cellLooks.getOrNull(index);
          final blockLook = key == null ? null : looks?.looks[key];

          return switch ((isDug(cell), look.coloring)) {
            (true, _) => (
              position: cell.position,
              look: null,
              color: _air.withValues(alpha: _airAlpha),
              isSeeThrough: true,
            ),
            (false, .zone) => (
              position: cell.position,
              look: null,
              color: zoneColor(cell.box),
              isSeeThrough: false,
            ),
            (false, .block) => (
              position: cell.position,
              look: blockLook,
              color: colors[cell.block] ?? fallbackColor(cell.block),
              isSeeThrough: false,
            ),
          };
        })
        .toIList();
    final mesh = solidMesh(blocks);
    final atlas = ref
        .watch(
          textureAtlasProvider(
            agentName: agentName,
            textures: mesh
                .map((face) => face.texture)
                .where((texture) => texture != blankTexture)
                .toISet(),
          ),
        )
        .value;

    return RepaintBoundary(
      child: CustomPaint(
        painter: SolidPainter(
          mesh: mesh,
          positions: blocks.map((block) => block.position).toIList(),
          atlas: atlas,
          orbit: orbit,
          edgeColor: theme.colors.background,
        ),
        size: .infinite,
      ),
    );
  }
}
