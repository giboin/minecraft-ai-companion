import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _barRadius = 16.0;
const _minimumTapSize = 48.0;

class AgentMessageField extends ConsumerStatefulWidget {
  const AgentMessageField({required this.agent, super.key});

  final Agent agent;

  @override
  ConsumerState<AgentMessageField> createState() => _AgentMessageFieldState();
}

class _AgentMessageFieldState extends ConsumerState<AgentMessageField> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _send() {
    final message = _controller.text.trim();
    if (message.isEmpty || !widget.agent.isInGame) return;
    unawaited(
      runSendAgentMessage(ref, agentName: widget.agent.name, message: message),
    );
    _controller.clear();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final agent = widget.agent;

    return GlassPanel(
      radius: _barRadius,
      padding: theme.edgeInsets.p1_5,
      child: Row(
        children: [
          Expanded(
            child: TextField(
              controller: _controller,
              enabled: agent.isInGame,
              onSubmitted: (_) => _send(),
              style: theme.textStyles.body(),
              decoration: InputDecoration(
                hintText: l10n.messageHint(agent.name),
                filled: false,
                constraints: const BoxConstraints(minHeight: _minimumTapSize),
                border: .none,
                enabledBorder: .none,
                focusedBorder: .none,
                disabledBorder: .none,
              ),
            ),
          ),
          const AppGap.g2(),
          ValueListenableBuilder(
            valueListenable: _controller,
            builder: (_, input, _) => FilledButton(
              onPressed: agent.isInGame && input.text.trim().isNotEmpty
                  ? _send
                  : null,
              child: Text(l10n.send, semanticsLabel: l10n.sendTo(agent.name)),
            ),
          ),
        ],
      ),
    );
  }
}
