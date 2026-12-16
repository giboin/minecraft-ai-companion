import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/view/agent_presence_style.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _pillAlpha = 0.14;
const _pillBorderAlpha = 0.25;

class AgentPresencePill extends StatelessWidget {
  const AgentPresencePill({required this.presence, super.key});

  final AgentPresence presence;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final color = presence.color(theme.colors);

    return DecoratedBox(
      decoration: ShapeDecoration(
        color: color.withValues(alpha: _pillAlpha),
        shape: StadiumBorder(
          side: BorderSide(color: color.withValues(alpha: _pillBorderAlpha)),
        ),
      ),
      child: Padding(
        padding: .symmetric(
          horizontal: theme.spacing.s2_5,
          vertical: theme.spacing.s1,
        ),
        child: Row(
          mainAxisSize: .min,
          spacing: theme.spacing.s1_5,
          children: [
            StatusDot(color: color),
            Text(
              presence.label(l10n),
              style: theme.textStyles.caption(color: color),
            ),
          ],
        ),
      ),
    );
  }
}
