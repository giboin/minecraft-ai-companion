import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/structure_heroes.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_canvas.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _thumbnailSize = 120.0;

class StructureThumbnail extends StatelessWidget {
  const StructureThumbnail({
    required this.name,
    required this.layout,
    required this.agentName,
    super.key,
  });

  final String name;
  final StructureLayout? layout;
  final String? agentName;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final layout = this.layout;

    return SizedBox.square(
      dimension: _thumbnailSize,
      child: DecoratedBox(
        decoration: theme.surfaces.well(),
        child: layout == null
            ? const SizedBox.shrink()
            : Hero(
                tag: structureModelTag(name),
                child: SolidCanvas(
                  layout: layout,
                  look: (
                    cut:
                        layout.cells
                            .map((cell) => cell.position.up)
                            .maxOrNull ??
                        0,
                    coloring: .block,
                    isAirShown: false,
                  ),
                  orbit: const AlwaysStoppedAnimation(restingOrbit),
                  agentName: agentName,
                ),
              ),
      ),
    );
  }
}
