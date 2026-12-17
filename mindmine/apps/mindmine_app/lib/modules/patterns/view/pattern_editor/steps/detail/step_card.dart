import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class StepCard extends StatelessWidget {
  const StepCard({
    required this.title,
    required this.children,
    this.trailing,
    super.key,
  });

  final String title;
  final IList<Widget> children;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return GlassPanel(
      padding: theme.edgeInsets.p4,
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s3,
        children: [
          Row(
            children: [
              Expanded(child: Text(title, style: theme.textStyles.subtitle())),
              ?trailing,
            ],
          ),
          ...children,
        ],
      ),
    );
  }
}
