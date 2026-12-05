import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/view/agent_presence_style.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _tileRadius = 9.0;
const _selectedTopAlpha = 0.3;
const _selectedBottomAlpha = 0.18;

class AgentListTile extends StatelessWidget {
  const AgentListTile({
    required this.agent,
    required this.isSelected,
    required this.onSelected,
    super.key,
  });

  final Agent agent;
  final bool isSelected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final presenceColor = agent.presence.color(theme.colors);

    return Semantics(
      selected: isSelected,
      child: AppTap(
        onTap: onSelected,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: isSelected
                ? LinearGradient(
                    begin: .topCenter,
                    end: .bottomCenter,
                    colors: [
                      theme.colors.primary.withValues(alpha: _selectedTopAlpha),
                      theme.colors.primary.withValues(
                        alpha: _selectedBottomAlpha,
                      ),
                    ],
                  )
                : null,
            borderRadius: const .all(.circular(_tileRadius)),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: kMinInteractiveDimension,
            ),
            child: Padding(
              padding: .symmetric(
                horizontal: theme.spacing.s2_5,
                vertical: theme.spacing.s1,
              ),
              child: Row(
                spacing: theme.spacing.s2_5,
                children: [
                  StatusDot(color: presenceColor),
                  Expanded(
                    child: Text(
                      agent.name,
                      maxLines: 1,
                      overflow: .ellipsis,
                      style: isSelected
                          ? theme.textStyles.bodyStrong()
                          : theme.textStyles.body(),
                    ),
                  ),
                  Flexible(
                    child: Text(
                      agent.presence.label(l10n),
                      maxLines: 1,
                      overflow: .ellipsis,
                      style: theme.textStyles.caption(
                        color: agent.isInGame
                            ? theme.colors.mutedForeground
                            : presenceColor,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
