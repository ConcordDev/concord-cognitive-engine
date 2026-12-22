import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RoomBar, nextRoomIndex } from '@/components/household/door/RoomBar';

describe('Home step 14 — phone room bar and keys', () => {
  it('shows Today, Chores, Food, House and More in one bar', () => {
    render(<RoomBar room="Dashboard" onRoom={() => {}} />);
    const bar = screen.getByTestId('room-bar');
    expect(bar.querySelectorAll('[role="tab"]')).toHaveLength(5);
    for (const n of ['Today', 'Chores', 'Food', 'House', 'More']) expect(screen.getByRole('tab', { name: n })).toBeInTheDocument();
  });

  it('arrow keys move focus between rooms, wrapping, and Home/End jump', () => {
    expect(nextRoomIndex(0, 'ArrowRight', 5)).toBe(1);
    expect(nextRoomIndex(4, 'ArrowRight', 5)).toBe(0);
    expect(nextRoomIndex(0, 'ArrowLeft', 5)).toBe(4);
    expect(nextRoomIndex(2, 'End', 5)).toBe(4);
    expect(nextRoomIndex(2, 'Home', 5)).toBe(0);
    expect(nextRoomIndex(2, 'x', 5)).toBeNull();
    render(<RoomBar room="Dashboard" onRoom={() => {}} />);
    const today = screen.getByRole('tab', { name: 'Today' });
    today.focus();
    fireEvent.keyDown(today, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Chores' }));
  });

  it('More opens the other rooms, picking one switches room, Escape closes it', () => {
    const onRoom = vi.fn();
    render(<RoomBar room="Dashboard" onRoom={onRoom} />);
    fireEvent.click(screen.getByRole('tab', { name: 'More' }));
    expect(screen.getByRole('menu', { name: 'More rooms' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pets' }));
    expect(onRoom).toHaveBeenCalledWith('Pets');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('the bar is phone-only and fixed above the lens button', () => {
    render(<RoomBar room="Chores" onRoom={() => {}} />);
    const cls = screen.getByTestId('room-bar').className;
    expect(cls).toContain('fixed');
    expect(cls).toContain('sm:hidden');
    expect(screen.getByRole('tab', { name: 'Chores' })).toHaveAttribute('aria-selected', 'true');
  });
});
