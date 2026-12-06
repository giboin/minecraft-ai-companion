import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noAddress = '';

class ServerModelTab extends ConsumerStatefulWidget {
  const ServerModelTab({
    required this.initialChoice,
    required this.onChanged,
    super.key,
  });

  final ServerModelChoice? initialChoice;
  final ValueChanged<ServerModelChoice?> onChanged;

  @override
  ConsumerState<ServerModelTab> createState() => _ServerModelTabState();
}

class _ServerModelTabState extends ConsumerState<ServerModelTab> {
  late final _addressController = TextEditingController(
    text: widget.initialChoice?.address ?? _noAddress,
  );
  late String _listedAddress = _addressController.text;
  late String? _modelName = widget.initialChoice?.modelName;
  String? _kindId;

  @override
  void initState() {
    super.initState();
    if (widget.initialChoice != null) return;
    ref.listenManual(modelSourcesProvider, (_, sources$) {
      final firstKind = sources$.value?.servers.firstOrNull;
      if (firstKind == null || _kindId != null) return;
      _addressController.text = firstKind.address;
      setState(() {
        _kindId = firstKind.id;
        _listedAddress = firstKind.address.trim();
      });
    }, fireImmediately: true);
  }

  @override
  void dispose() {
    _addressController.dispose();
    super.dispose();
  }

  void _report() {
    final address = _addressController.text.trim();
    final modelName = _modelName;
    widget.onChanged(
      address.isEmpty || modelName == null
          ? null
          : ServerModelChoice(address: address, modelName: modelName),
    );
  }

  void _listModelsOf(String address) {
    if (address.trim() == _listedAddress) return;
    setState(() {
      _listedAddress = address.trim();
      _modelName = null;
    });
    _report();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final kinds =
        ref.watch(modelSourcesProvider).value?.servers ?? const IList.empty();
    final kindId =
        _kindId ??
        kinds.firstWhereOrNull((kind) => kind.address == _listedAddress)?.id ??
        kinds.lastOrNull?.id;
    final models$ = _listedAddress.isEmpty
        ? const AsyncData(IList<String>.empty())
        : ref.watch(serverModelsProvider(_listedAddress));
    final models = models$.value ?? const IList.empty();

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(
          l10n.modelServerHint,
          style: theme.textStyles.hint(color: theme.colors.mutedForeground),
        ),
        DropdownButtonFormField<String>(
          // ignore: mindmine_lints/avoid_comments, a workaround
          // The field reads its initial value once: the key makes a new
          // field when the server kinds arrive.
          key: ValueKey(kinds.isEmpty),
          initialValue: kindId,
          decoration: InputDecoration(labelText: l10n.modelServerKind),
          items: [
            for (final kind in kinds)
              DropdownMenuItem(
                value: kind.id,
                child: Text(kind.name ?? l10n.modelServerOther),
              ),
          ],
          onChanged: (id) {
            final kind = kinds.firstWhereOrNull((known) => known.id == id);
            if (kind == null) return;
            setState(() => _kindId = kind.id);
            _addressController.text = kind.address;
            _listModelsOf(kind.address);
          },
        ),
        Focus(
          onFocusChange: (hasFocus) {
            if (!hasFocus) _listModelsOf(_addressController.text);
          },
          child: TextField(
            controller: _addressController,
            decoration: InputDecoration(labelText: l10n.modelServerAddress),
            style: theme.textStyles.data(),
            keyboardType: .url,
            onSubmitted: _listModelsOf,
            onTapOutside: (_) => _listModelsOf(_addressController.text),
          ),
        ),
        DropdownButtonFormField<String>(
          key: ValueKey(_listedAddress),
          initialValue: models.contains(_modelName) ? _modelName : null,
          decoration: InputDecoration(
            labelText: l10n.modelSelect,
            helperText: models$.hasError ? null : l10n.modelServerListHint,
          ),
          items: [
            for (final model in models)
              DropdownMenuItem(value: model, child: Text(model)),
          ],
          onChanged: (model) {
            setState(() => _modelName = model);
            _report();
          },
        ),
        if (models$.hasError)
          Semantics(
            liveRegion: true,
            child: Text(
              l10n.modelServerListFailed,
              style: theme.textStyles.hint(color: theme.colors.destructive),
            ),
          ),
      ],
    );
  }
}
