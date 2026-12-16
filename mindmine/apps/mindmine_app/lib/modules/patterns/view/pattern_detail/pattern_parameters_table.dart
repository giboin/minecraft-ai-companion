import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/view/pattern_parameter_text.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _tableWidth = 420.0;

class PatternParametersTable extends StatelessWidget {
  const PatternParametersTable({required this.parameters, super.key});

  final IList<PatternParameter> parameters;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final headerStyle = theme.textStyles.caption(
      color: theme.colors.mutedForeground,
    );
    final cellPadding = EdgeInsets.all(theme.spacing.s2);

    return SizedBox(
      width: MediaQuery.textScalerOf(context).scale(_tableWidth),
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s2_5,
        children: [
          Text(l10n.patternParametersTitle, style: theme.textStyles.subtitle()),
          GlassPanel(
            padding: theme.edgeInsets.p2,
            child: Table(
              columnWidths: const {0: IntrinsicColumnWidth()},
              children: [
                TableRow(
                  children:
                      [
                            l10n.patternParameterName,
                            l10n.patternParameterDefault,
                            l10n.patternParameterValues,
                          ]
                          .map(
                            (header) => Padding(
                              padding: cellPadding,
                              child: Text(header, style: headerStyle),
                            ),
                          )
                          .toList(),
                ),
                for (final parameter in parameters)
                  TableRow(
                    children:
                        [
                              parameter.name,
                              parameter.defaultText,
                              _valuesText(
                                parameter,
                                l10n.patternParameterRange,
                              ),
                            ]
                            .map(
                              (cell) => Padding(
                                padding: cellPadding,
                                child: Text(
                                  cell,
                                  style: theme.textStyles.hint(),
                                ),
                              ),
                            )
                            .toList(),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

String _valuesText(
  PatternParameter parameter,
  String Function(int minimum, int maximum) range,
) {
  final values = switch (parameter) {
    NumberParameter(:final minimum, :final maximum) => range(minimum, maximum),
    ChoiceParameter(:final choices) => choices.join(', '),
    FlagParameter() => 'true, false',
  };

  return parameter.doc.isEmpty ? values : '$values · ${parameter.doc}';
}
