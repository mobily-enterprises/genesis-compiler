using System;

class Program
{
    [Obsolete]
    static void Helper() { }

    void Run()
    {
        this.Next();
        Helper();
        Console.WriteLine("x");
        Func<int> f = () => 1;
        f();
    }

    void Next() { }

    static void Main(string[] args) { new Program().Run(); }
}
