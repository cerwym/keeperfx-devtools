import * as vscode from 'vscode';
import { RawImageEditorProvider } from './rawImageEditor';
import { UIEditorProvider } from './uiEditor/UIEditorProvider';
import { DatViewerProvider } from './datViewer';
import { SaveViewerProvider } from './saveViewer/SaveViewerProvider';
import { CodeLinks, registerShowInSave } from './codeLink/linkProvider';

// Global output channel for extension logs
export let outputChannel: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext) {
	// Create output channel
	outputChannel = vscode.window.createOutputChannel('KeeperFX DevTools');
	context.subscriptions.push(outputChannel);
	
	outputChannel.appendLine('KeeperFX Developer Tools activated');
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

	// Register the DAT sprite viewer for .dat files
	const datProvider = new DatViewerProvider(context);
	const datRegistration = vscode.window.registerCustomEditorProvider(
		'keeperfx.datViewer',
		datProvider,
		{
			webviewOptions: {
				retainContextWhenHidden: true
			},
			supportsMultipleEditorsPerDocument: false
		}
	);

	// Register the save viewer and its links to the game source
	const codeLinks = new CodeLinks();
	const saveViewer = SaveViewerProvider.register(context, codeLinks);
	context.subscriptions.push(codeLinks, saveViewer.disposable, registerShowInSave(codeLinks, saveViewer.provider));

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

	// Register command to show logs
	const showLogsCommand = vscode.commands.registerCommand(
		'keeperfx.showLogs',
		() => {
			outputChannel.show();
		}
	);

	context.subscriptions.push(rawRegistration, uiEditorRegistration, datRegistration, openSourceCommand, showLogsCommand);
}

// This method is called when your extension is deactivated
export function deactivate() {}
