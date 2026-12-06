import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/infra/mutations/agent_mutations.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _dialogMaximumWidth = 560.0;
const _descriptionMinimumLines = 4;
const _descriptionMaximumLines = 8;

class FeedbackDialog extends ConsumerStatefulWidget {
  const FeedbackDialog({required this.agentName, super.key});

  final String agentName;

  @override
  ConsumerState<FeedbackDialog> createState() => _FeedbackDialogState();
}

class _FeedbackDialogState extends ConsumerState<FeedbackDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final reply = await runOpenFeedbackIssue(
      ref,
      agentName: widget.agentName,
      description: _controller.text,
    );
    if (reply.isAccepted && mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final (isSending, isRefused) = switch (ref.watch(
      openFeedbackIssueMutation,
    )) {
      MutationPending() => (true, false),
      MutationSuccess(value: AgentReply(isAccepted: false)) ||
      MutationError() => (false, true),
      MutationIdle() || MutationSuccess() => (false, false),
    };

    return PopScope(
      canPop: !isSending,
      child: DialogBlur(
        child: AlertDialog(
          constraints: const BoxConstraints(maxWidth: _dialogMaximumWidth),
          title: Text(l10n.feedbackTitle),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: .min,
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s3,
              children: [
                Text(
                  l10n.feedbackHint,
                  style: theme.textStyles.hint(
                    color: theme.colors.mutedForeground,
                  ),
                ),
                TextField(
                  controller: _controller,
                  autofocus: true,
                  minLines: _descriptionMinimumLines,
                  maxLines: _descriptionMaximumLines,
                  decoration: InputDecoration(
                    labelText: l10n.feedbackDescription,
                    alignLabelWithHint: true,
                  ),
                ),
                Text(
                  l10n.feedbackNotice(widget.agentName),
                  style: theme.textStyles.body(
                    color: theme.colors.mutedForeground,
                  ),
                ),
                if (isRefused)
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      l10n.feedbackRefused,
                      style: theme.textStyles.body(
                        color: theme.colors.destructive,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: isSending ? null : () => Navigator.of(context).pop(),
              child: Text(l10n.cancel),
            ),
            FilledButton(
              onPressed: isSending ? null : () => unawaited(_send()),
              child: Text(l10n.feedbackOpen),
            ),
          ],
        ),
      ),
    );
  }
}
