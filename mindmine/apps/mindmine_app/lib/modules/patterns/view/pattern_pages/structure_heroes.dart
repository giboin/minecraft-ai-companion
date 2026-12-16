import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

String structureBackgroundTag(String name) => 'structure-background-$name';

String structureModelTag(String name) => 'structure-model-$name';

class StructureBackground extends StatelessWidget {
  const StructureBackground({required this.name, super.key});

  final String name;

  @override
  Widget build(BuildContext context) => Hero(
    tag: structureBackgroundTag(name),
    flightShuttleBuilder: (_, _, _, _, _) =>
        const GlassPanel(child: SizedBox.expand()),
    child: const GlassPanel(child: SizedBox.expand()),
  );
}
