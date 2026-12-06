import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/domain/usecases/service_of.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_note.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noModelName = '';

class ServiceModelTab extends ConsumerStatefulWidget {
  const ServiceModelTab({
    required this.initialChoice,
    required this.hasSavedKey,
    required this.onChanged,
    required this.onKeyChanged,
    super.key,
  });

  final ServiceModelChoice? initialChoice;
  final bool hasSavedKey;
  final ValueChanged<ServiceModelChoice?> onChanged;
  final ValueChanged<String> onKeyChanged;

  @override
  ConsumerState<ServiceModelTab> createState() => _ServiceModelTabState();
}

class _ServiceModelTabState extends ConsumerState<ServiceModelTab> {
  late final _modelController = TextEditingController(
    text: widget.initialChoice?.modelName ?? _noModelName,
  );
  late String? _api = widget.initialChoice?.api;

  @override
  void initState() {
    super.initState();
    ref.listenManual(modelSourcesProvider, (_, sources$) {
      final firstService = sources$.value?.services.firstOrNull;
      if (firstService == null || _api != null) return;
      setState(() => _api = firstService.api);
      // ignore: mindmine_lints/avoid_comments, a workaround
      // The first call comes in initState: the parent cannot rebuild then.
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => _report(firstService.api),
      );
    }, fireImmediately: true);
  }

  @override
  void dispose() {
    _modelController.dispose();
    super.dispose();
  }

  void _report(String? api) => widget.onChanged(
    api == null
        ? null
        : ServiceModelChoice(api: api, modelName: _modelController.text.trim()),
  );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final services =
        ref.watch(modelSourcesProvider).value?.services ?? const IList.empty();
    final service = serviceOf(services, _api);
    final hasSavedKey = widget.hasSavedKey && _api == widget.initialChoice?.api;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        ModelNote(text: l10n.modelServiceWarning, tone: .warning),
        ModelNote(text: l10n.modelServiceCapabilities, tone: .info),
        DropdownButtonFormField<String>(
          // ignore: mindmine_lints/avoid_comments, a workaround
          // The field reads its initial value once: the key makes a new
          // field when the services arrive.
          key: ValueKey(services.isEmpty),
          initialValue: service?.api,
          decoration: InputDecoration(labelText: l10n.modelService),
          items: [
            for (final known in services)
              DropdownMenuItem(value: known.api, child: Text(known.name)),
          ],
          onChanged: (api) {
            setState(() => _api = api);
            _report(api);
          },
        ),
        TextField(
          controller: _modelController,
          decoration: InputDecoration(
            labelText: l10n.modelSelect,
            hintText: service?.modelHint,
          ),
          style: theme.textStyles.data(),
          onChanged: (_) => _report(_api),
        ),
        TextField(
          decoration: InputDecoration(
            labelText: l10n.modelServiceKey,
            helperText: hasSavedKey
                ? l10n.modelServiceKeySaved
                : l10n.modelServiceKeyHint,
            helperMaxLines: 2,
          ),
          style: theme.textStyles.data(),
          obscureText: true,
          autocorrect: false,
          enableSuggestions: false,
          onChanged: widget.onKeyChanged,
        ),
      ],
    );
  }
}
