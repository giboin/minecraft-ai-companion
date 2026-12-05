import 'package:flutter/material.dart';
import 'package:mindmine/modules/agents/domain/usecases/vital_icon_fills.dart';
import 'package:mindmine/modules/agents/view/agent_vitals/vital_sprites.dart';
import 'package:mindmine/modules/agents/view/pixel_sprite/pixel_icon.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _iconSize = 18.0;
const _iconGap = 1.0;
const _noValue = '-';

class VitalGauge extends StatelessWidget {
  const VitalGauge({
    required this.label,
    required this.value,
    required this.maximum,
    required this.sprites,
    required this.isReversed,
    super.key,
  });

  final String label;
  final int? value;
  final int? maximum;
  final VitalSprites sprites;
  final bool isReversed;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final value = this.value;
    final maximum = this.maximum;
    final fills = vitalIconFills(value: value, maximum: maximum);
    final valueText = switch ((value, maximum)) {
      (null, _) => _noValue,
      (final points?, null) => '$points',
      (final points?, final mostPoints?) => '$points/$mostPoints',
    };

    return Semantics(
      label: '$label $valueText',
      child: ExcludeSemantics(
        child: FittedBox(
          fit: .scaleDown,
          alignment: .centerLeft,
          child: IntrinsicWidth(
            child: Column(
              crossAxisAlignment: .stretch,
              children: [
                Row(
                  mainAxisAlignment: .spaceBetween,
                  children: [
                    Text(
                      label,
                      style: theme.textStyles.caption(
                        color: theme.colors.mutedForeground,
                      ),
                    ),
                    const AppGap.g3(),
                    Text(valueText, style: theme.textStyles.data()),
                  ],
                ),
                const AppGap.g2(),
                Row(
                  mainAxisSize: .min,
                  children: [
                    for (final fill in isReversed ? fills.reversed : fills)
                      Padding(
                        padding: const .only(right: _iconGap),
                        child: PixelIcon(
                          sprite: sprites.of(fill),
                          size: _iconSize,
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
