import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/mutations/server_mutations.dart';
import 'package:mindmine/modules/agents/view/agent_reply_text.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _fieldWidth = 280.0;
const _hintWidth = 560.0;
const _hintMaximumLines = 3;

class AgentNameEditor extends ConsumerStatefulWidget {
  const AgentNameEditor({
    required this.agentName,
    required this.onRenamed,
    super.key,
  });

  final String agentName;
  final ValueChanged<String> onRenamed;

  @override
  ConsumerState<AgentNameEditor> createState() => _AgentNameEditorState();
}

class _AgentNameEditorState extends ConsumerState<AgentNameEditor> {
  final _nameController = TextEditingController();
  final _fieldFocusNode = FocusNode();
  final _editButtonFocusNode = FocusNode();
  bool _isEditing = false;
  bool _isRenaming = false;
  String? _refusal;

  @override
  void dispose() {
    _nameController.dispose();
    _fieldFocusNode.dispose();
    _editButtonFocusNode.dispose();
    super.dispose();
  }

  void _startEditing() {
    _nameController.text = widget.agentName;
    _nameController.selection = .new(
      baseOffset: 0,
      extentOffset: widget.agentName.length,
    );
    setState(() {
      _isEditing = true;
      _refusal = null;
    });
  }

  void _stopEditing() {
    setState(() => _isEditing = false);
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => _editButtonFocusNode.requestFocus(),
    );
  }

  Future<void> _rename() async {
    final l10n = context.l10n;
    final view = View.of(context);
    final textDirection = Directionality.of(context);
    final onRenamed = widget.onRenamed;
    final newName = _nameController.text.trim();
    if (newName.isEmpty || newName == widget.agentName) return _stopEditing();
    setState(() => _isRenaming = true);
    final reply = await runRenameAgent(
      ref,
      agentName: widget.agentName,
      newName: newName,
    );
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The list of the agents can change before the reply and remove this
    // editor: the screen follows the new name all the same.
    if (reply.isAccepted) {
      onRenamed(newName);
      if (mounted) {
        setState(() {
          _isRenaming = false;
          _isEditing = false;
        });
      }

      return;
    }
    final refusal = reply.refusalText(
      l10n,
      name: newName,
      unknownRefusal: l10n.agentRenameRefused,
    );
    unawaited(SemanticsService.sendAnnouncement(view, refusal, textDirection));
    if (!mounted) return;
    setState(() {
      _isRenaming = false;
      _refusal = refusal;
    });
    _fieldFocusNode.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final textScaler = MediaQuery.textScalerOf(context);
    final refusal = _refusal;

    if (!_isEditing) {
      return Row(
        mainAxisSize: .min,
        children: [
          Flexible(
            child: Text(
              widget.agentName,
              style: theme.textStyles.headline(),
              maxLines: 1,
              overflow: .ellipsis,
            ),
          ),
          IconButton(
            focusNode: _editButtonFocusNode,
            onPressed: _startEditing,
            tooltip: l10n.renameOf(widget.agentName),
            icon: const Icon(Icons.edit_outlined),
          ),
        ],
      );
    }

    return Column(
      mainAxisSize: .min,
      crossAxisAlignment: .start,
      spacing: theme.spacing.s1,
      children: [
        SizedBox(
          width: textScaler.scale(_fieldWidth),
          child: CallbackShortcuts(
            bindings: {const SingleActivator(.escape): _stopEditing},
            child: TextField(
              controller: _nameController,
              focusNode: _fieldFocusNode,
              autofocus: true,
              readOnly: _isRenaming,
              onSubmitted: (_) => unawaited(_rename()),
              style: theme.textStyles.headline(),
              decoration: InputDecoration(
                labelText: l10n.renameField(widget.agentName),
                floatingLabelBehavior: .never,
                errorText: refusal,
                errorMaxLines: _hintMaximumLines,
              ),
            ),
          ),
        ),
        if (refusal == null)
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: textScaler.scale(_hintWidth)),
            child: Text(
              l10n.renameHint,
              style: theme.textStyles.caption(
                color: theme.colors.mutedForeground,
              ),
            ),
          ),
      ],
    );
  }
}
