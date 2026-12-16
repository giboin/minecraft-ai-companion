import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _listWidth = 520.0;

class PatternStepsList extends StatelessWidget {
  const PatternStepsList({required this.steps, super.key});

  final IList<PatternStep> steps;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final mutedColor = theme.colors.mutedForeground;

    return SizedBox(
      width: MediaQuery.textScalerOf(context).scale(_listWidth),
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s2_5,
        children: [
          Text(l10n.patternStepsTitle, style: theme.textStyles.subtitle()),
          GlassPanel(
            child: Column(
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s2,
              children: [
                for (final (index, step) in steps.indexed)
                  Row(
                    spacing: theme.spacing.s3,
                    children: [
                      Text(
                        '${index + 1}',
                        style: theme.textStyles.hint(color: mutedColor),
                      ),
                      Expanded(
                        child: Text.rich(
                          TextSpan(
                            children: [
                              TextSpan(
                                text: step.type,
                                style: theme.textStyles.data(),
                              ),
                              for (final field in step.fields)
                                TextSpan(
                                  text: ' · ${field.name} ${field.value}',
                                ),
                            ],
                          ),
                          style: theme.textStyles.hint(),
                        ),
                      ),
                      if (step.isOptional)
                        PatternChip(
                          label: l10n.patternStepOptional,
                          foreground: theme.colors.warning,
                          background: theme.colors.transparent,
                          border: theme.colors.warning,
                        ),
                    ],
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
