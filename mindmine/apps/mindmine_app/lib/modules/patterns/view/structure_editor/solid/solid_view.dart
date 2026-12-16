import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/orbit_projection.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/solid/solid_canvas.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _viewHeight = 520.0;
const _dragDevices = {
  PointerDeviceKind.mouse,
  PointerDeviceKind.touch,
  PointerDeviceKind.stylus,
};

class SolidView extends StatefulWidget {
  const SolidView({
    required this.layout,
    required this.agentName,
    required this.controller,
    super.key,
  });

  final StructureLayout layout;
  final String? agentName;
  final StructureEditorController controller;

  @override
  State<SolidView> createState() => _SolidViewState();
}

class _SolidViewState extends State<SolidView> {
  final _orbit = ValueNotifier<Orbit>(restingOrbit);
  SolidColoring _coloring = .block;
  bool _isAirShown = false;

  void _turn(int quarterTurns) =>
      _orbit.value = turnedOrbit(_orbit.value, quarterTurns);

  @override
  void dispose() {
    _orbit.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The empty level on top has nothing to show: the cut starts under it.
    final built = structureLevels(widget.layout)
        .skip(1)
        .map((level) => level.up);
    final cut = built.contains(widget.controller.level)
        ? (widget.controller.level ?? 0)
        : (built.firstOrNull ?? 0);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Wrap(
          spacing: theme.spacing.s2,
          runSpacing: theme.spacing.s2,
          crossAxisAlignment: .center,
          children: [
            IconButton(
              tooltip: l10n.structureTurnLeft,
              onPressed: () => _turn(-1),
              icon: const Icon(Icons.rotate_left),
            ),
            IconButton(
              tooltip: l10n.structureTurnRight,
              onPressed: () => _turn(1),
              icon: const Icon(Icons.rotate_right),
            ),
            Text(l10n.structureCutAbove, style: theme.textStyles.label()),
            for (final level in built.toList().reversed)
              ChoiceChip(
                label: Text('$level'),
                selected: level == cut,
                onSelected: (_) => widget.controller.pickLevel(level),
              ),
            SegmentedButton<SolidColoring>(
              segments: [
                ButtonSegment(
                  value: .block,
                  label: Text(l10n.structureColorByBlock),
                ),
                ButtonSegment(
                  value: .zone,
                  label: Text(l10n.structureColorByZone),
                ),
              ],
              selected: {_coloring},
              onSelectionChanged: (colorings) => setState(
                () => _coloring = colorings.firstOrNull ?? _coloring,
              ),
            ),
            FilterChip(
              label: Text(l10n.structureShowAir),
              selected: _isAirShown,
              onSelected: (isShown) => setState(() => _isAirShown = isShown),
            ),
          ],
        ),
        // ignore: mindmine_lints/avoid_comments, a workaround
        // The trackpad is left out: its two fingers scroll the page.
        GestureDetector(
          supportedDevices: _dragDevices,
          onPanUpdate: (details) =>
              _orbit.value = draggedOrbit(_orbit.value, details.delta),
          child: DecoratedBox(
            decoration: theme.surfaces.well(),
            child: SizedBox(
              height: _viewHeight,
              child: Semantics(
                label: l10n.structureSolidLabel(cut),
                child: SolidCanvas(
                  layout: widget.layout,
                  look: (
                    cut: cut,
                    coloring: _coloring,
                    isAirShown: _isAirShown,
                  ),
                  orbit: _orbit,
                  agentName: widget.agentName,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
