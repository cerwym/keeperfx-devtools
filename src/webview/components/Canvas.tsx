import React, { useRef, useEffect, useState, useCallback } from 'react';
import { MenuDefinition, ButtonDefinition } from '../../models/MenuDefinition';

interface CanvasProps {
    menu: MenuDefinition;
    selectedButtonId: string | null;
    onButtonSelect: (buttonId: string) => void;
    onButtonMove: (buttonId: string, deltaX: number, deltaY: number) => void;
    onButtonResize: (buttonId: string, width: number, height: number) => void;
}

interface DragState {
    buttonId: string;
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
}

interface ResizeState {
    buttonId: string;
    startX: number;
    startY: number;
    initialWidth: number;
    initialHeight: number;
    handle: 'se' | 'sw' | 'ne' | 'nw';
}

export const Canvas: React.FC<CanvasProps> = ({
    menu,
    selectedButtonId,
    onButtonSelect,
    onButtonMove,
    onButtonResize
}) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [dragState, setDragState] = useState<DragState | null>(null);
    const [resizeState, setResizeState] = useState<ResizeState | null>(null);
    const [scale, setScale] = useState(1);
    const [gridSize] = useState(8);
    const [showGrid, setShowGrid] = useState(true);

    // Resolve position (handle 'center' special case)
    const resolvePosition = useCallback((pos: number | 'center', menuSize: number, buttonSize: number): number => {
        if (pos === 'center') {
            return (menuSize / 2) - (buttonSize / 2);
        }
        return pos;
    }, []);

    // Render the canvas
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Set canvas size
        canvas.width = menu.size.width;
        canvas.height = menu.size.height;

        // Clear canvas
        ctx.fillStyle = '#1e1e1e';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Draw grid
        if (showGrid) {
            ctx.strokeStyle = '#333';
            ctx.lineWidth = 1;
            for (let x = 0; x < canvas.width; x += gridSize) {
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, canvas.height);
                ctx.stroke();
            }
            for (let y = 0; y < canvas.height; y += gridSize) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(canvas.width, y);
                ctx.stroke();
            }
        }

        // Draw center lines
        ctx.strokeStyle = '#555';
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(canvas.width / 2, 0);
        ctx.lineTo(canvas.width / 2, canvas.height);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, canvas.height / 2);
        ctx.lineTo(canvas.width, canvas.height / 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Draw buttons
        menu.buttons.forEach(button => {
            const x = resolvePosition(button.position.x, menu.size.width, button.size.width);
            const y = resolvePosition(button.position.y, menu.size.height, button.size.height);
            const isSelected = button.id === selectedButtonId;

            // Button background
            ctx.fillStyle = isSelected ? '#0e639c' : '#3e3e3e';
            ctx.fillRect(x, y, button.size.width, button.size.height);

            // Button border
            ctx.strokeStyle = isSelected ? '#007acc' : '#555';
            ctx.lineWidth = isSelected ? 2 : 1;
            ctx.strokeRect(x, y, button.size.width, button.size.height);

            // Button label
            ctx.fillStyle = '#fff';
            ctx.font = '12px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
                button.id,
                x + button.size.width / 2,
                y + button.size.height / 2
            );

            // Button type indicator
            ctx.fillStyle = '#888';
            ctx.font = '10px sans-serif';
            ctx.fillText(
                button.type,
                x + button.size.width / 2,
                y + button.size.height / 2 + 15
            );

            // Resize handles for selected button
            if (isSelected) {
                const handleSize = 6;
                ctx.fillStyle = '#007acc';
                
                // Corner handles
                [[x, y], [x + button.size.width, y],
                 [x, y + button.size.height], [x + button.size.width, y + button.size.height]]
                .forEach(([hx, hy]) => {
                    ctx.fillRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
                });
            }
        });
    }, [menu, selectedButtonId, showGrid, gridSize, resolvePosition]);

    const getButtonAt = useCallback((x: number, y: number): ButtonDefinition | null => {
        // Iterate in reverse order (topmost button clicked)
        for (let i = menu.buttons.length - 1; i >= 0; i--) {
            const button = menu.buttons[i];
            const btnX = resolvePosition(button.position.x, menu.size.width, button.size.width);
            const btnY = resolvePosition(button.position.y, menu.size.height, button.size.height);

            if (x >= btnX && x <= btnX + button.size.width &&
                y >= btnY && y <= btnY + button.size.height) {
                return button;
            }
        }
        return null;
    }, [menu, resolvePosition]);

    const getResizeHandle = useCallback((button: ButtonDefinition, x: number, y: number): string | null => {
        const btnX = resolvePosition(button.position.x, menu.size.width, button.size.width);
        const btnY = resolvePosition(button.position.y, menu.size.height, button.size.height);
        const handleSize = 6;
        const tolerance = 3;

        const handles = [
            { name: 'nw', x: btnX, y: btnY },
            { name: 'ne', x: btnX + button.size.width, y: btnY },
            { name: 'sw', x: btnX, y: btnY + button.size.height },
            { name: 'se', x: btnX + button.size.width, y: btnY + button.size.height }
        ];

        for (const handle of handles) {
            if (Math.abs(x - handle.x) < handleSize + tolerance &&
                Math.abs(y - handle.y) < handleSize + tolerance) {
                return handle.name;
            }
        }

        return null;
    }, [menu, resolvePosition]);

    const handleMouseDown = (e: React.MouseEvent) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left) / scale;
        const y = (e.clientY - rect.top) / scale;

        const clickedButton = getButtonAt(x, y);
        if (!clickedButton) return;

        // Check if clicked on resize handle
        if (selectedButtonId === clickedButton.id) {
            const handle = getResizeHandle(clickedButton, x, y);
            if (handle) {
                setResizeState({
                    buttonId: clickedButton.id,
                    startX: x,
                    startY: y,
                    initialWidth: clickedButton.size.width,
                    initialHeight: clickedButton.size.height,
                    handle: handle as any
                });
                return;
            }
        }

        // Start dragging
        onButtonSelect(clickedButton.id);
        const btnX = resolvePosition(clickedButton.position.x, menu.size.width, clickedButton.size.width);
        const btnY = resolvePosition(clickedButton.position.y, menu.size.height, clickedButton.size.height);
        
        setDragState({
            buttonId: clickedButton.id,
            startX: x,
            startY: y,
            initialX: btnX,
            initialY: btnY
        });
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left) / scale;
        const y = (e.clientY - rect.top) / scale;

        if (resizeState) {
            const deltaX = x - resizeState.startX;
            const deltaY = y - resizeState.startY;

            let newWidth = resizeState.initialWidth;
            let newHeight = resizeState.initialHeight;

            if (resizeState.handle.includes('e')) {
                newWidth = Math.max(20, resizeState.initialWidth + deltaX);
            } else if (resizeState.handle.includes('w')) {
                newWidth = Math.max(20, resizeState.initialWidth - deltaX);
            }

            if (resizeState.handle.includes('s')) {
                newHeight = Math.max(20, resizeState.initialHeight + deltaY);
            } else if (resizeState.handle.includes('n')) {
                newHeight = Math.max(20, resizeState.initialHeight - deltaY);
            }

            onButtonResize(resizeState.buttonId, Math.round(newWidth), Math.round(newHeight));
        } else if (dragState) {
            const deltaX = x - dragState.startX;
            const deltaY = y - dragState.startY;

            onButtonMove(
                dragState.buttonId,
                Math.round(deltaX),
                Math.round(deltaY)
            );

            setDragState({
                ...dragState,
                initialX: dragState.initialX + deltaX,
                initialY: dragState.initialY + deltaY,
                startX: x,
                startY: y
            });
        }
    };

    const handleMouseUp = () => {
        setDragState(null);
        setResizeState(null);
    };

    return (
        <div className="canvas-wrapper">
            <div className="canvas-toolbar">
                <label>
                    <input
                        type="checkbox"
                        checked={showGrid}
                        onChange={(e) => setShowGrid(e.target.checked)}
                    />
                    Show Grid
                </label>
                <label>
                    Zoom: {Math.round(scale * 100)}%
                    <input
                        type="range"
                        min="50"
                        max="200"
                        value={scale * 100}
                        onChange={(e) => setScale(parseInt(e.target.value) / 100)}
                    />
                </label>
            </div>
            <div className="canvas-container" style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                <canvas
                    ref={canvasRef}
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={handleMouseUp}
                    className="ui-canvas"
                />
            </div>
        </div>
    );
};
