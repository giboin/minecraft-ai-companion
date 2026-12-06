import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _defaultHost = 'localhost';
const _portWidth = 120.0;
const _highestPort = 65535;

class JoinWorldAddressForm extends StatefulWidget {
  const JoinWorldAddressForm({
    required this.isJoining,
    required this.onJoin,
    super.key,
  });

  final bool isJoining;
  final void Function(String host, int port) onJoin;

  @override
  State<JoinWorldAddressForm> createState() => _JoinWorldAddressFormState();
}

class _JoinWorldAddressFormState extends State<JoinWorldAddressForm> {
  final _hostController = TextEditingController(text: _defaultHost);
  final _portController = TextEditingController();

  @override
  void dispose() {
    _hostController.dispose();
    _portController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final portWidth = MediaQuery.textScalerOf(context).scale(_portWidth);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Text(
          l10n.worldAddressHint,
          style: theme.textStyles.hint(color: theme.colors.mutedForeground),
        ),
        ListenableBuilder(
          listenable: Listenable.merge([_hostController, _portController]),
          builder: (_, _) {
            final host = _hostController.text.trim();
            final port = int.tryParse(_portController.text);
            final onJoin =
                widget.isJoining ||
                    host.isEmpty ||
                    port == null ||
                    port < 1 ||
                    port > _highestPort
                ? null
                : () => widget.onJoin(host, port);

            return Row(
              spacing: theme.spacing.s2,
              children: [
                Expanded(
                  child: TextField(
                    controller: _hostController,
                    onSubmitted: (_) => onJoin?.call(),
                    decoration: InputDecoration(labelText: l10n.worldHost),
                  ),
                ),
                SizedBox(
                  width: portWidth,
                  child: TextField(
                    controller: _portController,
                    onSubmitted: (_) => onJoin?.call(),
                    keyboardType: .number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    decoration: InputDecoration(labelText: l10n.worldPortField),
                  ),
                ),
                FilledButton(
                  onPressed: onJoin,
                  child: Text(
                    l10n.worldJoin,
                    semanticsLabel: l10n.worldJoinLabel(
                      '$host:${_portController.text}',
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ],
    );
  }
}
