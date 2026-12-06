import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/domain/models/model_test.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/local_models_tab.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog_tab.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_test_line.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/server_model_tab.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/service_model_tab.dart';
import 'package:mindmine/shared/view/settings_dialog_frame.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noKey = '';

Future<void> showModelDialog(BuildContext context, ModelDialogTab tab) =>
    showDialog<void>(
      context: context,
      builder: (_) => ModelDialog(initialTab: tab),
    );

class ModelDialog extends ConsumerStatefulWidget {
  const ModelDialog({required this.initialTab, super.key});

  final ModelDialogTab initialTab;

  @override
  ConsumerState<ModelDialog> createState() => _ModelDialogState();
}

class _ModelDialogState extends ConsumerState<ModelDialog> {
  late ModelDialogTab _tab = widget.initialTab;
  ModelChoice? _editedDraft;
  bool _isDraftEdited = false;
  String _key = _noKey;
  ModelTest? _test;
  int _draftVersion = 0;

  void _changeDraft(ModelChoice? draft) => setState(() {
    _draftVersion++;
    _editedDraft = draft;
    _isDraftEdited = true;
    _test = null;
  });

  void _changeKey(String key) => setState(() {
    _draftVersion++;
    _key = key;
    _test = null;
  });

  void _changeTab(ModelDialogTab tab) => setState(() {
    _draftVersion++;
    _tab = tab;
    _editedDraft = null;
    _isDraftEdited = false;
    _key = _noKey;
    _test = null;
  });

  String? get _typedKey {
    final key = _key.trim();

    return key.isEmpty ? null : key;
  }

  Future<void> _runTest(ModelChoice draft) async {
    setState(() => _test = null);
    final testedVersion = _draftVersion;
    final test = await runTestModel(ref, draft, key: _typedKey);
    if (mounted && testedVersion == _draftVersion) {
      setState(() => _test = test);
    }
  }

  Future<void> _apply(ModelChoice draft) async {
    final test = await runSelectModel(ref, draft, key: _typedKey);
    if (!mounted) return;
    if (test.result == .failed) {
      setState(() => _test = test);
    } else {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final saved = ref.watch(savedBotsModelProvider).value;
    final localName = ref.watch(selectedModelProvider).value?.name;
    final draft = _isDraftEdited
        ? _editedDraft
        : _savedDraftOf(_tab, saved?.choice, localName);
    final isTesting = ref.watch(testModelMutation) is MutationPending;
    final isApplying = ref.watch(selectModelMutation) is MutationPending;
    final canApply = switch ((_tab, draft, _test?.result)) {
      (.local, AppModelChoice(), _) ||
      (
        _,
        ServerModelChoice() || ServiceModelChoice(),
        .complete || .partial,
      ) => true,
      _ => false,
    };
    final (serverDraft, serviceDraft) = switch (draft) {
      final ServerModelChoice choice => (choice, null),
      final ServiceModelChoice choice => (null, choice),
      AppModelChoice() || null => (null, null),
    };

    return SettingsDialogFrame(
      title: l10n.modelDialogTitle,
      hint: l10n.modelDialogHint,
      footnote: switch ((_tab, canApply, _test?.result)) {
        (.local, _, .failed) => l10n.modelApplyFailed,
        (_, true, _) => l10n.modelApplyHint,
        (.local, false, _) => null,
        (_, false, _) => l10n.modelTestFirst,
      },
      body: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: .stretch,
          spacing: theme.spacing.s4,
          children: [
            SegmentedButton<ModelDialogTab>(
              segments: [
                ButtonSegment(value: .local, label: Text(l10n.modelTabLocal)),
                ButtonSegment(value: .server, label: Text(l10n.modelTabServer)),
                ButtonSegment(
                  value: .service,
                  label: Text(l10n.modelTabService),
                ),
              ],
              selected: {_tab},
              showSelectedIcon: false,
              onSelectionChanged: (tabs) =>
                  _changeTab(tabs.firstOrNull ?? _tab),
            ),
            switch (_tab) {
              .local => LocalModelsTab(
                selectedName: draft?.modelName,
                onSelected: (name) =>
                    _changeDraft(AppModelChoice(modelName: name)),
              ),
              .server => ServerModelTab(
                initialChoice: serverDraft,
                onChanged: _changeDraft,
              ),
              .service => ServiceModelTab(
                initialChoice: serviceDraft,
                hasSavedKey: saved?.hasKey ?? false,
                onChanged: _changeDraft,
                onKeyChanged: _changeKey,
              ),
            },
            if (_tab != .local)
              ModelTestLine(
                test: _test,
                isRunning: isTesting || isApplying,
                onTest: draft == null ? null : () => _runTest(draft),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l10n.cancel),
        ),
        FilledButton(
          onPressed: canApply && !isApplying && draft != null
              ? () => _apply(draft)
              : null,
          child: Text(l10n.modelApply),
        ),
      ].lock,
    );
  }
}

ModelChoice? _savedDraftOf(
  ModelDialogTab tab,
  ModelChoice? savedChoice,
  String? localName,
) => switch ((tab, savedChoice)) {
  (.local, _) when localName != null => AppModelChoice(modelName: localName),
  (.server, final ServerModelChoice choice) => choice,
  (.service, final ServiceModelChoice choice) => choice,
  _ => null,
};
