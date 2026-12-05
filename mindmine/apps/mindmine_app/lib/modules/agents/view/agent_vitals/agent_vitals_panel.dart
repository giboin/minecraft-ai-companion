import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/view/agent_vitals/vital_gauge.dart';
import 'package:mindmine/modules/agents/view/agent_vitals/vital_sprites.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class AgentVitalsPanel extends StatelessWidget {
  const AgentVitalsPanel({required this.state, super.key});

  final AgentState? state;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final state = this.state;

    return GlassPanel(
      child: SizedBox(
        width: .infinity,
        child: Wrap(
          alignment: .spaceBetween,
          spacing: theme.spacing.s4,
          runSpacing: theme.spacing.s3,
          children: [
            VitalGauge(
              label: l10n.statHealth,
              value: state?.health,
              maximum: state?.maxHealth,
              sprites: heartSprites,
              isReversed: false,
            ),
            VitalGauge(
              label: l10n.statHunger,
              value: state?.hunger,
              maximum: state?.maxHunger,
              sprites: foodSprites,
              isReversed: true,
            ),
          ],
        ),
      ),
    );
  }
}
