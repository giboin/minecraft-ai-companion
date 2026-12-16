import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/structure_heroes.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_canvas.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _miniHeight = 150.0;

class MiniSolid extends StatelessWidget {
  const MiniSolid({
    required this.name,
    required this.layout,
    required this.cut,
    required this.agentName,
    required this.onOpened,
    super.key,
  });

  final String name;
  final StructureLayout layout;
  final int cut;
  final String? agentName;
  final VoidCallback onOpened;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return AppTap(
      onTap: onOpened,
      semanticLabel: l10n.structureOpenSolid,
      child: DecoratedBox(
        decoration: theme.surfaces.well(),
        child: Column(
          crossAxisAlignment: .stretch,
          children: [
            SizedBox(
              height: _miniHeight,
              child: Hero(
                tag: structureModelTag(name),
                child: SolidCanvas(
                  layout: layout,
                  look: (cut: cut, coloring: .block, isAirShown: false),
                  orbit: const AlwaysStoppedAnimation(restingOrbit),
                  agentName: agentName,
                ),
              ),
            ),
            Padding(
              padding: theme.edgeInsets.p2,
              child: Text(
                l10n.structureMiniSolid(cut),
                style: theme.textStyles.caption(),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
