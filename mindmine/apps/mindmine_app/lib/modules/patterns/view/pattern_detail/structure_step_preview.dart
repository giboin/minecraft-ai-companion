import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structure_preview.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_canvas.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _previewHeight = 150.0;
const _sideRoom = 96.0;

class StructureStepPreview extends ConsumerWidget {
  const StructureStepPreview({
    required this.name,
    required this.documentText,
    required this.zones,
    required this.agentName,
    required this.onOpened,
    super.key,
  });

  final String name;
  final String documentText;
  final int zones;
  final String? agentName;
  final VoidCallback onOpened;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final layout = switch (ref
        .watch(
          structureLayoutProvider(
            documentText: documentText,
            name: name,
            args: const IMap.empty(),
          ),
        )
        .value) {
      StructureLaidOut(layout: final laidOut) => laidOut,
      StructureNotLaidOut() || null => null,
    };
    final size = layout == null ? null : layoutSize(layout);

    return SizedBox(
      height: _previewHeight,
      child: DecoratedBox(
        decoration: theme.surfaces.well(),
        child: Stack(
          children: [
            if (layout != null)
              Positioned.fill(
                child: Padding(
                  padding: const .symmetric(horizontal: _sideRoom),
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
            if (size != null && layout != null)
              Positioned(
                left: theme.spacing.s3,
                right: theme.spacing.s3,
                bottom: theme.spacing.s2,
                child: Text(
                  l10n.structureCardSummary(
                    size.width,
                    size.height,
                    size.depth,
                    zones,
                    layout.marks.length,
                    layout.base,
                  ),
                  style: theme.textStyles.caption(
                    color: theme.colors.mutedForeground,
                  ),
                ),
              ),
            Positioned(
              top: theme.spacing.s1,
              right: theme.spacing.s1,
              child: TextButton.icon(
                onPressed: onOpened,
                icon: const Icon(Icons.edit_outlined),
                label: Text(
                  l10n.patternEdit,
                  semanticsLabel: l10n.structureEditLabel(name),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
