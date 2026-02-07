import * as vscode from 'vscode';
import { RawImageEditorProvider } from './rawImageEditor';
import { UIEditorProvider } from './uiEditor/UIEditorProvider';

export function activate(context: vscode.ExtensionContext) {
	console.log('KeeperFX Developer Tools is now active');

	// Register the custom editor provider for .raw files
	const rawProvider = new RawImageEditorProvider(context);
	const rawRegistration = vscode.window.registerCustomEditorProvider(
		'keeperfx.rawImageViewer',
		rawProvider,
		{
			webviewOptions: {
				retainContextWhenHidden: true
			},
			supportsMultipleEditorsPerDocument: false
		}
	);

	// Register the UI editor provider for menu JSON files
	const uiEditorRegistration = UIEditorProvider.register(context);

	// Register command to open JSON source in split view
	const openSourceCommand = vscode.commands.registerCommand(
		'keeperfx.uiEditor.openSource',
		async (uri?: vscode.Uri) => {
			// If no URI provided, try to get it from active editor
			if (!uri) {
				const activeEditor = vscode.window.activeTextEditor;
				if (activeEditor) {
					uri = activeEditor.document.uri;
				}
			}

			if (uri) {
				await vscode.commands.executeCommand('vscode.openWith', uri, 'default', {
					viewColumn: vscode.ViewColumn.Beside,
					preserveFocus: false
				});
			}
		}
	);

	context.subscriptions.push(rawRegistration, uiEditorRegistration, openSourceCommand);
}

// This method is called when your extension is deactivated
export function deactivate() {}
