using System;
using System.Management.Automation;
using System.Runtime.InteropServices;

namespace NemogrimFile
{
    /// 객체를 화면에 그리는 동안에만 콘솔을 한글 코드페이지로 바꾸는 Out-Default.
    /// 함수로 감싸면 명령이 실패해도 $?가 True가 되므로 원래 명령을 상속한다.
    [Cmdlet("Out", "Default")]
    public class OutDefault : Microsoft.PowerShell.Commands.OutDefaultCommand
    {
        [DllImport("kernel32.dll")]
        static extern uint GetConsoleOutputCP();
        [DllImport("kernel32.dll")]
        static extern bool SetConsoleOutputCP(uint page);

        const uint Utf8 = 65001;
        static readonly uint Wide = (uint)System.Globalization.CultureInfo.CurrentCulture.TextInfo.OEMCodePage;
        bool drawing;

        void Draw(Action action)
        {
            bool change = GetConsoleOutputCP() == Utf8 && SetConsoleOutputCP(Wide);
            try { action(); }
            finally { if (change) SetConsoleOutputCP(Utf8); }
        }

        protected override void ProcessRecord()
        {
            // 다른 프로그램의 출력은 문자열로 온다. 그 프로그램이 쓰는 동안에는 바꾸지 않는다.
            bool text = InputObject != null && InputObject.BaseObject is string;
            if (text && !drawing) { base.ProcessRecord(); return; }
            drawing = !text;
            Draw(base.ProcessRecord);
        }

        protected override void EndProcessing()
        {
            if (drawing) Draw(base.EndProcessing);
            else base.EndProcessing();
        }
    }
}
